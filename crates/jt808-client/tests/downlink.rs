mod common;
use common::*;
use jt808_client::*;
use jt808_protocol::*;
use std::time::Duration;
use tokio::net::TcpListener;

async fn setup(version: ProtocolVersion) -> (Terminal, Peer, PhoneNumber) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let phone = PhoneNumber::new("13800000001").unwrap();
    let mut config = TerminalConfig::new(
        version,
        phone.clone(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.mode = TerminalMode::Manual;
    config.automatic_downlink = Some(true);
    config.limits.text_retention = 2;
    let terminal = Terminal::start(config).unwrap();
    let (stream, _) = listener.accept().await.unwrap();
    terminal
        .control()
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
        .await
        .unwrap();
    (terminal, Peer::new(stream, version), phone)
}
async fn command(
    peer: &mut Peer,
    version: ProtocolVersion,
    phone: &PhoneNumber,
    serial: u16,
    body: MessageBody,
) {
    let header = FrameHeader::new(version, body.message_id(), phone.clone(), serial);
    for frame in encode_message(&header, &body, 1023).unwrap() {
        peer.write(&frame).await;
    }
}
fn assert_ack(frame: &DecodedFrame, id: u16, serial: u16, result: u8) {
    let MessageBody::TerminalAck(value) = body(frame) else {
        panic!()
    };
    assert_eq!(
        (
            value.reply_message_id,
            value.reply_serial_number,
            value.result
        ),
        (id, serial, result)
    );
}

#[tokio::test]
async fn each_version_answers_position_parameters_properties_and_text_from_its_state() {
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let (mut terminal, mut peer, phone) = setup(version).await;
        let control = terminal.control();
        let mut position = control.data().await.unwrap().position;
        position.latitude = 12_345_678;
        position.speed = 123;
        control.set_position(position.clone()).await.unwrap();
        command(&mut peer, version, &phone, 10, MessageBody::PositionQuery).await;
        let MessageBody::PositionReply(reply) = body(&peer.next().await) else {
            panic!()
        };
        assert_eq!(reply.reply_serial_number, 10);
        assert_eq!(reply.position, position);
        let items = vec![
            Parameter {
                id: 1,
                value: 30u32.to_be_bytes().to_vec().into(),
            },
            Parameter {
                id: 0x13,
                value: b"127.0.0.9".to_vec().into(),
            },
            Parameter {
                id: 0xf0000000,
                value: vec![0x7d, 0x7e].into(),
            },
        ];
        command(
            &mut peer,
            version,
            &phone,
            11,
            MessageBody::SetParameters(ParameterList {
                items: items.clone(),
            }),
        )
        .await;
        assert_ack(&peer.next().await, 0x8103, 11, 0);
        command(&mut peer, version, &phone, 12, MessageBody::QueryParameters).await;
        let MessageBody::ParameterReply(reply) = body(&peer.next().await) else {
            panic!()
        };
        assert_eq!(reply.reply_serial_number, 12);
        assert_eq!(reply.items, items);
        if version != ProtocolVersion::V2011 {
            command(
                &mut peer,
                version,
                &phone,
                13,
                MessageBody::QuerySpecificParameters(SpecificParameterQuery {
                    ids: vec![0xf0000000, 0x9999, 1],
                }),
            )
            .await;
            let MessageBody::ParameterReply(reply) = body(&peer.next().await) else {
                panic!()
            };
            assert_eq!(reply.reply_serial_number, 13);
            assert_eq!(reply.items, vec![items[2].clone(), items[0].clone()]);
            let mut properties = control.data().await.unwrap().properties;
            properties.terminal_type = 0x101;
            properties.firmware_version = "独立终端".into();
            control.set_properties(properties).await.unwrap();
            command(&mut peer, version, &phone, 14, MessageBody::QueryProperties).await;
            let MessageBody::PropertiesReply(reply) = body(&peer.next().await) else {
                panic!()
            };
            assert_eq!(reply.terminal_type, 0x101);
            assert_eq!(reply.firmware_version, "独立终端");
        } else {
            let header = FrameHeader::new(version, 0x8107, phone.clone(), 14);
            peer.write(&encode_frame(&header, &[]).unwrap()).await;
            assert_ack(&peer.next().await, 0x8107, 14, 3);
        }
        for serial in 20..23 {
            command(
                &mut peer,
                version,
                &phone,
                serial,
                MessageBody::Text(TextMessage {
                    flags: 1,
                    text_type: (version == ProtocolVersion::V2019).then_some(1),
                    text: format!("文本{serial}"),
                }),
            )
            .await;
            assert_ack(&peer.next().await, 0x8300, serial, 0);
        }
        let data = control.data().await.unwrap();
        assert_eq!(data.texts.len(), 2);
        assert_eq!(data.texts[0].text, "文本21");
        // The changed server-address parameter did not move this active connection.
        assert_eq!(control.snapshot().state, TerminalState::EndpointReady);
        terminal.stop().await.unwrap();
    }
}

#[tokio::test]
async fn malformed_set_is_atomic_unknown_commands_are_rejected_and_acknowledgments_never_loop() {
    let version = ProtocolVersion::V2013;
    let (mut terminal, mut peer, phone) = setup(version).await;
    let control = terminal.control();
    command(
        &mut peer,
        version,
        &phone,
        1,
        MessageBody::SetParameters(ParameterList {
            items: vec![Parameter {
                id: 1,
                value: 30u32.to_be_bytes().to_vec().into(),
            }],
        }),
    )
    .await;
    assert_ack(&peer.next().await, 0x8103, 1, 0);
    let header = FrameHeader::new(version, 0x8103, phone.clone(), 2);
    let invalid: HexBytes = "02000000010400000063000000020100".parse().unwrap();
    peer.write(&encode_frame(&header, invalid.as_bytes()).unwrap())
        .await;
    assert_ack(&peer.next().await, 0x8103, 2, 2);
    assert_eq!(
        control.data().await.unwrap().parameters[0].value.as_bytes(),
        &30u32.to_be_bytes()
    );
    let unknown = FrameHeader::new(version, 0x8fff, phone.clone(), 3);
    peer.write(&encode_frame(&unknown, &[0x7d, 0x7e]).unwrap())
        .await;
    let response = peer.next().await;
    assert_ack(&response, 0x8fff, 3, 3);
    peer.reply(&response, ack(&response, 0)).await;
    assert!(
        tokio::time::timeout(Duration::from_millis(25), peer.next())
            .await
            .is_err()
    );
    let malformed_ack = FrameHeader::new(version, 0x8001, phone, 5);
    peer.write(&encode_frame(&malformed_ack, &[]).unwrap())
        .await;
    assert!(
        tokio::time::timeout(Duration::from_millis(25), peer.next())
            .await
            .is_err()
    );
    terminal.stop().await.unwrap();
}

#[tokio::test]
async fn two_terminals_keep_different_positions_properties_and_parameter_stores() {
    let version = ProtocolVersion::V2013;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut clients = Vec::new();
    for i in 1..=2u16 {
        let phone = PhoneNumber::new(format!("1380000000{i}")).unwrap();
        let mut config = TerminalConfig::new(
            version,
            phone.clone(),
            TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
        );
        config.mode = TerminalMode::Manual;
        config.automatic_downlink = Some(true);
        config.initial_data.position.speed = i * 10;
        config.initial_data.properties.terminal_type = i;
        let terminal = Terminal::start(config).unwrap();
        let (stream, _) = listener.accept().await.unwrap();
        clients.push((terminal, Peer::new(stream, version), phone));
    }
    let (_, first_peer, phone) = &mut clients[0];
    command(
        first_peer,
        version,
        phone,
        1,
        MessageBody::SetParameters(ParameterList {
            items: vec![Parameter {
                id: 1,
                value: 30u32.to_be_bytes().to_vec().into(),
            }],
        }),
    )
    .await;
    assert_ack(&first_peer.next().await, 0x8103, 1, 0);
    for (i, (terminal, peer, phone)) in clients.iter_mut().enumerate() {
        command(peer, version, phone, 2, MessageBody::QueryParameters).await;
        let MessageBody::ParameterReply(reply) = body(&peer.next().await) else {
            panic!()
        };
        assert_eq!(reply.items.len(), usize::from(i == 0));
        command(peer, version, phone, 3, MessageBody::PositionQuery).await;
        let MessageBody::PositionReply(reply) = body(&peer.next().await) else {
            panic!()
        };
        assert_eq!(reply.position.speed, (i as u16 + 1) * 10);
        command(peer, version, phone, 4, MessageBody::QueryProperties).await;
        let MessageBody::PropertiesReply(reply) = body(&peer.next().await) else {
            panic!()
        };
        assert_eq!(reply.terminal_type, i as u16 + 1);
        terminal.stop().await.unwrap();
    }
}
