use jt808_protocol::*;
use std::{collections::VecDeque, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
};

pub struct Peer {
    stream: TcpStream,
    decoder: FrameDecoder,
    queued: VecDeque<DecodedFrame>,
}
impl Peer {
    pub fn new(stream: TcpStream, version: ProtocolVersion) -> Self {
        Self {
            stream,
            decoder: FrameDecoder::new(DecodeOptions {
                version: Some(version),
                ..Default::default()
            })
            .unwrap(),
            queued: VecDeque::new(),
        }
    }
    pub async fn next(&mut self) -> DecodedFrame {
        self.next_or_closed()
            .await
            .expect("client closed before expected frame")
    }
    pub async fn next_or_closed(&mut self) -> Option<DecodedFrame> {
        tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                if let Some(frame) = self.queued.pop_front() {
                    return Some(frame);
                }
                let mut buffer = [0; 4096];
                let size = self.stream.read(&mut buffer).await.unwrap();
                if size == 0 {
                    return None;
                }
                for frame in self.decoder.push(&buffer[..size]) {
                    self.queued.push_back(frame.unwrap());
                }
            }
        })
        .await
        .unwrap()
    }
    pub async fn reply(&mut self, request: &DecodedFrame, body: MessageBody) {
        let h = &request.header.header;
        let header = FrameHeader::new(
            h.version.unwrap(),
            body.message_id(),
            h.phone_number.clone(),
            0xf00d,
        );
        for wire in encode_message(&header, &body, 1023).unwrap() {
            self.write(&wire).await;
        }
    }
    pub async fn write(&mut self, wire: &[u8]) {
        self.stream.write_all(wire).await.unwrap();
    }
}
pub fn ack(request: &DecodedFrame, result: u8) -> MessageBody {
    MessageBody::PlatformAck(CommonAck {
        reply_serial_number: request.header.header.serial_number,
        reply_message_id: request.header.header.message_id,
        result,
    })
}
pub fn body(frame: &DecodedFrame) -> MessageBody {
    decode_body(
        frame.header.header.message_id,
        frame.header.header.version,
        frame.body.as_bytes(),
    )
    .unwrap()
    .body
}
