// 下面只标注固定样本。构建时逐字节核对消息体，避免样本修改后仍展示旧的字段解释。
export interface Field {
  path: string
  name: string
  hex: string
  value: string
  note: string
}

export interface Section {
  name: string
  fields: Field[]
}

function field(path: string, name: string, hex: string, value: string, note: string): Field {
  return { path, name, hex, value, note }
}

const position = [
  field('alarm', '报警标志', '00000001', '紧急报警', '按位读取。最低位为 1，表示紧急报警。'),
  field('status', '状态', '0000000C', '南纬、西经', '第 2、3 位都为 1，分别表示南纬和西经。第 1 位为 0，表示未定位。'),
  field('latitude', '纬度', '000F4240', '南纬 1°', '1 000 000 除以一百万得到 1°，南北方向看状态的第 2 位。'),
  field('longitude', '经度', '001E8480', '西经 2°', '2 000 000 除以一百万得到 2°，东西方向看状态的第 3 位。'),
  field('altitude', '高程', '000A', '10 米', '以米为单位。'),
  field('speed', '速度', '007B', '12.3 km/h', '原始整数为 123，每个单位代表 0.1 km/h。'),
  field('direction', '方向', '005A', '90° · 正东', '从正北开始顺时针计，范围为 0 到 359 度。'),
  field('time', '时间', '240229123456', '2024-02-29 12:34:56', 'BCD 每字节两位数字，依次读取年月日时分秒。模拟器保留原始日历时间。'),
]

function nested(prefix: string, fields: Field[]) {
  return fields.map(f => ({ ...f, path: prefix + '.' + f.path }))
}

function equipment(id: string, version: string) {
  const modern = version === '2019'
  const maker = modern && id === '0100' ? 11 : 5
  const model = modern ? 30 : version === '2013' ? 20 : 8
  const terminal = modern ? 30 : 7
  return [
    field('manufacturer', '制造商 ID', '3132333435'.padEnd(maker * 2, '0'), maker + ' 字节', '2019 版注册用 11 字节，属性应答仍用 5 字节。'),
    field('terminalModel', '终端型号', '4142'.padEnd(model * 2, '0'), 'AB', '本版占 ' + model + ' 字节。JSON 填 Hex，编码时在右边补零。'),
    field('terminalId', '终端 ID', '30303030303031'.padEnd(terminal * 2, '0'), '0000001', '本版占 ' + terminal + ' 字节。帧头另有终端手机号。'),
  ]
}

function bodySections(id: string, version: string): Section[] {
  const modern = version === '2019'
  const body = (...fields: Field[]) => [{ name: '消息体', fields }]
  const reply = (hex: string) => field('replySerialNumber', '应答流水号', hex, String(parseInt(hex, 16)), '对应原请求的帧头流水号。应答自己的流水号在帧头中。')
  const auth = field('authenticationCode', '鉴权码', 'D6D0CEC4', '中文', '样本用两个汉字演示 GBK 编码，占 4 字节。实际鉴权请使用平台分配的值。')
  const satellites = (n: string) => field('extras', '卫星数', '31010' + n, n + ' 颗', '31 是附加项 ID，01 表示随后有 1 字节的值。')
  switch (id) {
    case '0001':
    case '8001':
      return body(reply('7D7E'),
        field('replyMessageId', '应答消息 ID', '0200', '0x0200', id === '8001' ? '原消息为位置上报，JSON 用十进制 512 表示。' : '此样本仅检验字段编码。实际终端应答要填平台下发的指令 ID，例如 0x8103。'),
        field('result', '结果', '03', '不支持', '本例展示结果码 3。成功时此字段为 0。'))
    case '0100':
      return body(
        field('provinceId', '省域 ID', '001F', '31', '省域和市县域各占 2 字节。'),
        field('cityId', '市县域 ID', '0001', '1', '与省域 ID 一起使用。'),
        ...equipment(id, version),
        field('plateColor', '车牌颜色', '01', '1', '颜色代码为 0 时，车辆标识填写 VIN。'),
        field('vehicleIdentification', '车辆标识', 'D6D0CEC4', '中文', '这里用两个汉字演示 GBK 编码，联调时按平台要求填写车牌或 VIN。'))
    case '8100':
      return body(reply('1234'),
        field('result', '注册结果', '00', '成功', '结果为 0 才携带鉴权码。'),
        field('authenticationCode', '鉴权码', '616263', 'abc', '终端保存平台下发的鉴权码，供后续鉴权使用。'))
    case '0102':
      return modern ? body(
        field('authenticationCodeLength', '鉴权码长度', '04', '4 字节', '按 GBK 字节数计算，只计算鉴权码。'), auth,
        field('imei', 'IMEI', '313233343536373839303132333435', '123456789012345', '固定 15 位 ASCII 数字。'),
        field('softwareVersion', '软件版本', '7631'.padEnd(40, '0'), 'v1', '占 20 字节，右侧补零。')) : body(auth)
    case '0200':
      return [
        { name: '位置基本信息', fields: position },
        { name: '附加项', fields: [
          field('extras', '里程', '01040000007B', '12.3 km', '01 是里程，04 表示值占 4 字节。原始值 123，单位 0.1 km。'),
          field('extras', '油量', '02020064', '10 L', '原始值 100，单位 0.1 L。'),
          field('extras', '记录速度', '0302007B', '12.3 km/h', '行驶记录功能获取的速度，单位 0.1 km/h。'),
          field('extras', '信号强度', '30011F', '31', '30 表示信号强度，值为 1 字节的原始代码。'),
          satellites('8'),
          field('extras', '未知附加项', 'E0027D7E', '0xE0', '模拟器保留这两个原始字节。发送时 7D 和 7E 分别转义。'),
          field('extras', '重复里程', '010400000001', '0.1 km', '同一 ID 出现两次，两项都会按原顺序保留。'),
        ].map((f, i) => ({ ...f, path: 'extras[' + i + ']' })) },
      ]
    case '0201':
      return body(reply('7D7E'), ...nested('position', position))
    case '0704':
      return [
        { name: '批次', fields: [
          field('count', '记录数', '0002', '2 条', '每条记录前都有独立的长度字段。两条记录共用一个帧头流水号。'),
          field('kind', '位置数据类型', '00', '正常上报', '00 表示正常批量上报，01 表示盲区补报。'),
        ] },
        ...['001C', '001F'].map((hex, i) => ({
          name: '第 ' + (i + 1) + ' 条位置',
          fields: nested('records[' + i + ']', [
            field('length', '记录长度', hex, parseInt(hex, 16) + ' 字节', i === 0
              ? '仅有 28 字节的位置基本信息。记录长度不包含长度字段本身。'
              : '28 字节基本信息加 3 字节卫星数附加项。两条记录都无需另加帧头和校验码。'),
            ...position,
            ...(i === 1 ? [{ ...satellites('5'), path: 'extras[0]' }] : []),
          ]),
        })),
      ]
    case '8103':
    case '0104':
      return body(...(id === '0104' ? [reply('1234')] : []),
        field('count', '参数总数', '03', '3 项', '每项依次为 4 字节 ID、1 字节值长度和参数值。'),
        field('items[0]', '心跳间隔', '00000001040000001E', '30 秒', '参数 0x0001 的值占 4 字节。场景显式设置的周期优先。'),
        field('items[1]', '主服务器地址', '0000001304D6D0CEC4', '中文', '样本用汉字演示 GBK 字符串。设置地址参数不会切换当前连接。'),
        field('items[2]', '未知参数', 'FEEDBEEF027D7E', '0xFEEDBEEF', '保留原始参数值 7D 7E。'))
    case '8106':
      return body(
        field('count', '参数总数', '02', '2 项', '只列出需要查询的参数 ID。'),
        field('ids[0]', '心跳间隔', '00000001', '0x0001', '参数 ID 占 4 字节，查询时不带参数值。'),
        field('ids[1]', '位置上报间隔', '00000029', '0x0029', 'JSON 中的十进制 ID 为 41。'))
    case '0107':
      return body(
        field('terminalType', '终端类型', '0101', '0x0101', '用 16 位标志表示终端类型。'),
        ...equipment(id, version),
        field('iccid', 'ICCID', '89860012345678901234', '89860012345678901234', '10 字节 BCD，保留全部 20 位数字。'),
        field('hardwareVersionLength', '硬件版本长度', '01', '1 字节', '后面紧跟硬件版本。'),
        field('hardwareVersion', '硬件版本', '48', 'H', '按前面的字节长度读取。'),
        field('firmwareVersionLength', '固件版本长度', '04', '4 字节', '按 GBK 编码后的字节数计算。'),
        field('firmwareVersion', '固件版本', 'D6D0CEC4', '中文', '本例中每个汉字占 2 字节。'),
        field('gnss', 'GNSS 属性', '0F', '0x0F', '保留卫星定位模块的属性标志。'),
        field('communication', '通信模块属性', '80', '0x80', '保留通信模块的原始属性标志。'))
    case '8300':
      return body(
        field('flags', '文本标志', 'A5', '0xA5', '模拟器保存标志与文本，不触发系统播报。'),
        ...(modern ? [field('textType', '文本类型', '02', '2', '2019 版在文本标志后多一个类型字节。')] : []),
        field('text', '文本内容', 'D6D0CEC4', '中文', '从此处到消息体末尾按 GBK 解码。'))
    default:
      return []
  }
}

export function sectionsFor(id: string, version: string, hex: string): Section[] {
  const modern = version === '2019'
  const raw = hex.slice(2, -2).replace(/7D01|7D02|../g, b => b === '7D01' ? '7D' : b === '7D02' ? '7E' : b)
  const phoneEnd = modern ? 30 : 20
  const size = raw.length / 2 - (modern ? 17 : 12) - 1
  const phone = raw.slice(modern ? 10 : 8, phoneEnd)
  const serial = raw.slice(phoneEnd, phoneEnd + 4)
  const check = raw.slice(-2)
  const header = [
    field('', '起始标识', '7E', '帧开始', '整帧偏移从这里的 0 开始。'),
    field('header.messageId', '消息 ID', id, '0x' + id, 'JSON 用十进制 ' + parseInt(id, 16) + ' 表示。'),
    field('header.properties', '消息体属性', raw.slice(4, 8), size + ' 字节', '低 10 位是转义前的消息体长度。本例未加密、未分包。'),
    ...(modern ? [field('header.version', '协议版本', '01', '2019', '版本标志为 1，紧随属性的版本字节为 01。')] : []),
    field('header.phoneNumber', '终端手机号', phone, phone, modern ? '2019 版使用 10 字节 BCD，共 20 位。' : '2011 和 2013 共用 6 字节 BCD 号码。仅凭旧版头无法区分这两版。'),
    field('header.serialNumber', '流水号', serial, String(parseInt(serial, 16)), '本帧的流水号。转义前占 2 字节，在本例的完整 Hex 中占 4 字节。'),
  ]
  const sections = [
    { name: '帧头', fields: header },
    ...bodySections(id, version).map(s => ({ ...s, fields: nested('body', s.fields) })),
    { name: '帧尾', fields: [
      field('', '校验码', check, '0x' + check, '对转义前的帧头和消息体逐字节异或，不含首尾标识。'),
      field('', '结束标识', '7E', '帧结束', '整帧到这里结束。'),
    ] },
  ]
  const fields = sections.flatMap(s => s.fields)
  // 只对帧内部做转义，按字节匹配，避免跨字节的 7D / 7E 被替换。
  for (const f of fields.slice(1, -1)) {
    f.hex = f.hex.replace(/../g, b => b === '7D' ? '7D01' : b === '7E' ? '7D02' : b)
  }
  if (fields.map(f => f.hex).join('') !== hex) throw new Error('示例与字段不一致 ' + version + ' / ' + id)
  for (const f of fields) f.hex = f.hex.match(/../g)!.join(' ')
  return sections
}
