//! Controlled local test peer. This uses the Rust codec and is not an independent reference.
use jt808_protocol::*;
use jt808_scenario::DurationValue;
use std::{net::SocketAddr, time::Instant};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream, UdpSocket},
    task::JoinSet,
};

#[tokio::main]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() != 3 {
        return Err("usage: mock_platform <tcp|udp> <listen-ip:port> <duration>".into());
    }
    let address: SocketAddr = args[1].parse()?;
    let duration = args[2].parse::<DurationValue>()?.as_duration();
    if args[0] == "tcp" {
        let listener = TcpListener::bind(address).await?;
        println!(
            "{}",
            serde_json::json!({"transport":"tcp","listening":listener.local_addr()?.to_string()})
        );
        let mut peers = JoinSet::new();
        let deadline = tokio::time::sleep(duration);
        tokio::pin!(deadline);
        loop {
            tokio::select! {
                _=&mut deadline=>break,
                incoming=listener.accept()=>{let (stream,_)=incoming?;peers.spawn(tcp(stream));},
                result=peers.join_next(),if !peers.is_empty()=>{if let Some(result)=result && let Err(error)=result? {eprintln!("{error}");}},
            }
        }
        peers.abort_all();
        while peers.join_next().await.is_some() {}
    } else if args[0] == "udp" {
        let socket = UdpSocket::bind(address).await?;
        println!(
            "{}",
            serde_json::json!({"transport":"udp","listening":socket.local_addr()?.to_string()})
        );
        let mut assembler = Reassembler::new(ReassemblyLimits::default())?;
        let mut buffer = vec![0; 65_535];
        let deadline = tokio::time::sleep(duration);
        tokio::pin!(deadline);
        loop {
            tokio::select! {
                _=&mut deadline=>break,
                incoming=socket.recv_from(&mut buffer)=>{
                    let (size,remote)=incoming?;
                    assembler.expire(Instant::now());
                    for frame in decode_datagram(&buffer[..size],DecodeOptions::default())? {
                        if let ReassemblyOutcome::Complete(message)=assembler.push(&remote.to_string(),0,frame?,Instant::now())? {
                            for frame in reply(&message)? {socket.send_to(&frame,remote).await?;}
                        }
                    }
                },
            }
        }
    } else {
        return Err("transport must be tcp or udp".into());
    }
    Ok(())
}
async fn tcp(mut stream: TcpStream) -> Result<()> {
    let mut decoder = FrameDecoder::new(DecodeOptions::default())?;
    let mut assembler = Reassembler::new(ReassemblyLimits::default())?;
    let mut buffer = [0; 8192];
    loop {
        let size = stream.read(&mut buffer).await.map_err(network)?;
        if size == 0 {
            return Ok(());
        }
        assembler.expire(Instant::now());
        for frame in decoder.push(&buffer[..size]) {
            if let ReassemblyOutcome::Complete(message) =
                assembler.push("connection", 0, frame?, Instant::now())?
            {
                for wire in reply(&message)? {
                    stream.write_all(&wire).await.map_err(network)?;
                }
            }
        }
    }
}
fn reply(message: &LogicalMessage) -> Result<Vec<Vec<u8>>> {
    let request = &message.header;
    let body = match request.message_id {
        0x0100 => MessageBody::RegistrationAck(RegistrationAck {
            reply_serial_number: request.serial_number,
            result: 0,
            authentication_code: Some(format!("code-{}", request.phone_number.logical())),
        }),
        0x0102 | 0x0002 | 0x0200 | 0x0704 => MessageBody::PlatformAck(CommonAck {
            reply_serial_number: request.serial_number,
            reply_message_id: request.message_id,
            result: 0,
        }),
        _ => return Ok(Vec::new()),
    };
    encode_message(
        &FrameHeader::new(
            request.version.unwrap_or(ProtocolVersion::V2013),
            body.message_id(),
            request.phone_number.clone(),
            999,
        ),
        &body,
        1023,
    )
}
fn network(error: std::io::Error) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Network, error.to_string())
}
