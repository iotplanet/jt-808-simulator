//! Bounded, explicit transport probes. They never create a terminal or a run.
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use jt808_scenario::{ServerAddress, Transport};
use serde::{Deserialize, Serialize};
use std::{
    io,
    net::{SocketAddr, ToSocketAddrs},
    sync::Arc,
    time::Duration,
};
use tokio::{
    net::{TcpStream, UdpSocket},
    sync::Semaphore,
    time::{Instant, timeout_at},
};

const BUDGET: Duration = Duration::from_secs(3);
const ATTEMPT: Duration = Duration::from_millis(750);
const MAX_ADDRESSES: usize = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ServerProbeStatus {
    TcpConnected,
    UdpResponded,
    UdpUnconfirmed,
    ConnectionRefused,
    ResolveFailed,
    TimedOut,
    Failed,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProbeResult {
    pub target: ServerAddress,
    pub status: ServerProbeStatus,
    pub duration_ms: u64,
    pub remote_address: Option<SocketAddr>,
    pub detail: Option<String>,
}

pub(crate) async fn probe(
    target: ServerAddress,
    slots: Arc<Semaphore>,
) -> Result<ServerProbeResult> {
    let target = target.normalized()?;
    if target.host.len() > 253 {
        return Err(
            SimulatorError::new(ErrorCategory::Configuration, "host exceeds 253 bytes").at("host"),
        );
    }
    let permit = slots.try_acquire_owned().map_err(|_| {
        SimulatorError::new(
            ErrorCategory::Capacity,
            "too many endpoint tests; try again shortly",
        )
    })?;
    let started = Instant::now();
    let deadline = started + BUDGET;
    let result = |status, remote_address, detail| ServerProbeResult {
        target: target.clone(),
        status,
        duration_ms: started.elapsed().as_millis() as u64,
        remote_address,
        detail,
    };
    // System DNS cannot be cancelled. Keep the admission slot with its worker
    // even if the caller times out, so slow lookups cannot accumulate unboundedly.
    let resolve_host = target.host.clone();
    let port = target.port;
    let resolve = tokio::task::spawn_blocking(move || {
        let addresses = (resolve_host.as_str(), port)
            .to_socket_addrs()
            .map(|addresses| addresses.take(MAX_ADDRESSES).collect::<Vec<_>>());
        (addresses, permit)
    });
    let (addresses, _permit) = match timeout_at(deadline, resolve).await {
        Ok(Ok((Ok(addresses), permit))) => (addresses, permit),
        Ok(Ok((Err(error), _))) => {
            return Ok(result(
                ServerProbeStatus::ResolveFailed,
                None,
                Some(error.to_string()),
            ));
        }
        Ok(Err(error)) => {
            return Ok(result(
                ServerProbeStatus::Failed,
                None,
                Some(error.to_string()),
            ));
        }
        Err(_) => return Ok(result(ServerProbeStatus::TimedOut, None, None)),
    };
    if addresses.is_empty() {
        return Ok(result(ServerProbeStatus::ResolveFailed, None, None));
    }
    let mut last = (ServerProbeStatus::Failed, None, None);
    let mut unconfirmed = None;
    let mut timed_out = false;
    let address_count = addresses.len();
    for (index, address) in addresses.into_iter().enumerate() {
        if Instant::now() >= deadline {
            timed_out = true;
            break;
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        let allowance = match target.transport {
            Transport::Tcp => remaining / (address_count - index) as u32,
            Transport::Udp => ATTEMPT,
        };
        let attempt_deadline = deadline.min(Instant::now() + allowance);
        match target.transport {
            Transport::Tcp => match timeout_at(attempt_deadline, TcpStream::connect(address)).await
            {
                Ok(Ok(stream)) => {
                    // No application data: the accepted connection closes immediately.
                    drop(stream);
                    return Ok(result(ServerProbeStatus::TcpConnected, Some(address), None));
                }
                Ok(Err(error)) => last = (failure(&error), Some(address), Some(error.to_string())),
                Err(_) => timed_out = true,
            },
            Transport::Udp => {
                let sent = timeout_at(attempt_deadline, async {
                    let bind = if address.is_ipv4() {
                        "0.0.0.0:0"
                    } else {
                        "[::]:0"
                    };
                    let socket = UdpSocket::bind(bind).await?;
                    socket.connect(address).await?;
                    // A zero-length datagram checks the transport without inventing
                    // a JT808 identity or triggering a valid protocol interaction.
                    socket.send(&[]).await?;
                    Ok::<_, io::Error>(socket)
                })
                .await;
                match sent {
                    Ok(Ok(socket)) => {
                        let mut response = [0; 1];
                        match timeout_at(attempt_deadline, socket.recv(&mut response)).await {
                            Ok(Ok(_)) => {
                                return Ok(result(
                                    ServerProbeStatus::UdpResponded,
                                    Some(address),
                                    None,
                                ));
                            }
                            Ok(Err(error)) => {
                                last = (failure(&error), Some(address), Some(error.to_string()))
                            }
                            Err(_) => unconfirmed = Some(address),
                        }
                    }
                    Ok(Err(error)) => {
                        last = (failure(&error), Some(address), Some(error.to_string()))
                    }
                    Err(_) => timed_out = true,
                }
            }
        }
    }
    if let Some(address) = unconfirmed {
        return Ok(result(
            ServerProbeStatus::UdpUnconfirmed,
            Some(address),
            None,
        ));
    }
    if timed_out {
        return Ok(result(ServerProbeStatus::TimedOut, last.1, None));
    }
    Ok(result(last.0, last.1, last.2))
}

fn failure(error: &io::Error) -> ServerProbeStatus {
    match error.kind() {
        io::ErrorKind::ConnectionRefused => ServerProbeStatus::ConnectionRefused,
        io::ErrorKind::TimedOut => ServerProbeStatus::TimedOut,
        _ => ServerProbeStatus::Failed,
    }
}

#[cfg(test)]
mod tests;
