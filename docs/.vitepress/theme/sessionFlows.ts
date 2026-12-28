import frames from './sessionFrames.json'

// 教学帧用发行版 CLI 离线编码。与手册的独立字段样本分开，这里同一流程的请求、应答需要配对。
interface Frame {
  id: string
  serialNumber: number
  replySerialNumber?: number
  replyMessageId?: number
  result?: number
  '2013': string
  '2019': string
}

export const states = {
  online: '在线', endpointReady: '连接就绪', registering: '注册中', registered: '已注册',
  authenticating: '鉴权中', failed: '失败', waitingReconnect: '等待重连', connecting: '连接中',
}

type State = keyof typeof states
interface Step {
  label: string
  note: string
  state: State
  frame?: Frame
}

function packet(key: keyof typeof frames, label: string, note: string, state: State = 'online'): Step {
  return { frame: frames[key], label, note, state }
}

const register = packet('register', '终端注册', 'TCP 已连通，终端用测试号码和设备资料申请注册。此时还不能判定终端在线。', 'registering')
const registered = packet('registered', '注册成功', '平台确认了流水号为 0 的注册请求，返回示例鉴权码 DEMO。接下来还要完成鉴权。', 'registered')
const authenticate = packet('authenticate', '终端鉴权', '终端把刚收到的 DEMO 发回平台。2019 版还带有鉴权码长度、IMEI 和软件版本。', 'authenticating')
const online = packet('online', '鉴权通过', '平台确认的是 0x0102，结果为 0。终端这时才上线，可以开始场景中的周期任务。')
const location = packet('location', '位置上报', '这次只上报一个位置点，速度字段 485 表示 48.5 km/h。留意这次的流水号 3。')

interface Flow {
  id: string
  title: string
  hint: string
  initial: State
  steps: Step[]
}

export const flows: Flow[] = [
  {
    id: 'start', title: '首次上线与位置上报', initial: 'endpointReady',
    hint: '心跳和位置上报接连发出。点最后两条应答，看平台分别确认了哪一条。',
    steps: [
      register, registered, authenticate, online,
      packet('heartbeat', '终端心跳', '终端用空消息体发送心跳。心跳和位置上报独立执行，可以同时等待应答。'),
      location,
      packet('heartbeatOk', '确认心跳', '虽然上一行是位置上报，这条应答引用的却是消息 0x0002、流水号 2，所以确认的是心跳。'),
      packet('locationOk', '确认位置', '512 对应 0x0200，应答流水号 3 指向位置上报。999 是平台给这条应答分配的流水号。'),
    ],
  },
  {
    id: 'preset', title: '已有鉴权码，直接鉴权', initial: 'endpointReady',
    hint: '示例使用已获得的鉴权码。连接建立后，第一帧就是 0x0102。',
    steps: [
      packet('preset', '直接鉴权', '客户端已预置示例鉴权码 DEMO，跳过注册。使用工作台自定义场景时，可在连接后直接发送鉴权并等待应答。', 'authenticating'),
      packet('presetOk', '鉴权通过', '平台接受了已有的鉴权码。没有出现 0x0100 和 0x8100 也能正常上线。'),
    ],
  },
  {
    id: 'registration-failed', title: '注册被拒绝', initial: 'endpointReady',
    hint: '平台有回复，但注册未通过。看看这条 0x8100 少了哪个字段。',
    steps: [
      register,
      packet('rejected', '拒绝注册', '注册结果为 1，响应中没有鉴权码。自动握手到此结束。请核对车辆和终端在平台上的登记状态。', 'failed'),
    ],
  },
  {
    id: 'auth-failed', title: '鉴权失败', initial: 'endpointReady',
    hint: '注册已成功，平台随后拒绝鉴权。对比正常上线流程的第 4 步。',
    steps: [
      register, registered, authenticate,
      packet('denied', '拒绝鉴权', '0x8001 引用鉴权消息 0x0102，结果为 1。核对鉴权码、终端号码和版本要求。明确拒绝会结束本次自动握手。', 'failed'),
    ],
  },
  {
    id: 'retry', title: '应答超时与报文重试', initial: 'endpointReady',
    hint: '本例把报文重试设为 1 次，默认是 0 次。比较两次注册的流水号和完整 Hex。',
    steps: [
      register,
      { label: '等待 5 秒，未收到应答', state: 'registering', note: '没有收到匹配的注册应答。可能是请求没到，也可能是回复迟到或丢失。这里 TCP 连接仍然正常。' },
      packet('register', '重发注册', '同一连接上重发完全相同的字节，原流水号仍为 0。平台可能收到两次注册，应考虑重复处理的影响。', 'registering'),
      registered, authenticate, online,
    ],
  },
  {
    id: 'reconnect', title: 'TCP 断线与重新上线', initial: 'online',
    hint: '终端已有缓存的鉴权码。旧连接上未确认的位置点，在重连后会怎样？',
    steps: [
      location,
      { label: 'TCP 断开，等待重连', state: 'waitingReconnect', note: '原请求尚未收到应答，连接中断后结束等待。项目允许重连，终端先按策略等待一段时间。' },
      { label: '再次建立 TCP 连接', state: 'connecting', note: '终端重新连接目标指令端口。前一次连接的待应答请求不会移到新连接。' },
      { label: '新连接就绪', state: 'endpointReady', note: '新连接已经建立。即使上次已经在线，这次仍需完成鉴权。' },
      packet('reauth', '复用鉴权码', '终端复用同一次运行中保存的 DEMO，直接发送鉴权。客户端库也可配置重新注册。', 'authenticating'),
      packet('recovered', '重新上线', '鉴权通过。允许在重连后恢复的周期任务可以继续执行。'),
      packet('nextLocation', '上报新位置', '这是下一轮新生成的位置，流水号为 5。断线前流水号为 3 的旧报文不会自动重放。'),
      packet('nextOk', '确认新位置', '平台确认了流水号 5。此前未确认的那条记录仍然保留原来的结果。'),
    ],
  },
  {
    id: 'downlink', title: '平台下发与自动应答', initial: 'online',
    hint: '终端已在线并启用自动下发处理。平台先查位置，再设置、读取参数，最后下发文本。',
    steps: [
      packet('query', '查询位置', '平台用空消息体查询当前位置。终端要在 0x0201 中引用本次查询的流水号。'),
      packet('queryReply', '返回位置', '位置查询应答带有原查询流水号 1000，后面是位置数据。主动上报 0x0200 没有这个前缀。'),
      packet('setParams', '设置参数', '平台将心跳间隔参数 0x0001 设为 30 秒，值为 00 00 00 1E。'),
      packet('setOk', '确认设置', '终端校验并保存了参数，返回成功。已在场景里明确设置的周期仍按场景执行。'),
      packet('getParams', '查询指定参数', '平台查询刚才设置的参数 0x0001。这里的参数 ID 和消息 ID 是两个不同的字段。'),
      packet('params', '返回参数', '应答对应流水号 1002。返回的参数值仍为 30 秒，说明终端已保存更新。'),
      packet('notice', '文本下发', '平台下发“测试”两个汉字，2019 版的消息体还包含文本类型。'),
      packet('noticeOk', '确认文本', '终端保留文本并回复 0x0001。收到通用应答的一方无需再次应答。'),
    ],
  },
]
