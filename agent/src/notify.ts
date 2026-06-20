import TelegramBot from 'node-telegram-bot-api'
import { readFileSync } from 'node:fs'

const BOT_TOKEN = process.env.TG_BOT_TOKEN!
const CHAT_ID = process.env.TG_CHAT_ID!
const PROXY = process.env.HTTPS_PROXY  // 国内必填，例：http://127.0.0.1:7890

if (!BOT_TOKEN || !CHAT_ID) {
  console.warn('[telegram] TG_BOT_TOKEN or TG_CHAT_ID missing, alerts will be no-op')
}

// 底层 request 库其实会自动读 HTTPS_PROXY；这里再显式传一遍 request.proxy，
// 是为了不依赖运行环境是否带着环境变量（比如 pm2 / launchd 里漏配）
const botOpts: any = { polling: false }
if (PROXY) botOpts.request = { proxy: PROXY }

// 推送专用 bot：永远 polling:false。可以在多个进程里 import，互不冲突。
export const pushBot = BOT_TOKEN ? new TelegramBot(BOT_TOKEN, botOpts) : null

// /status、/snapshot 用的轻量内存状态：主循环每轮决策后更新它
export const botState = {
  totalDecisions: 0,
  alertsTriggered: 0,     // 支付方向：自动支付次数
  lastTxUrl: '',          // 最近一笔链上动作的 basescan 链接
}

// In-memory dedupe map
const recentAlerts = new Map<string, number>()

// Mute state
let muteUntil = 0

export function isMuted() {
  return Date.now() < muteUntil
}

export function muteAlertsFor(ms: number) {
  muteUntil = Date.now() + ms
}

export async function sendTGAlert(
  text: string,
  opts: {
    dedupeKey?: string
    dedupeWindowMs?: number
    extra?: TelegramBot.SendMessageOptions
  } = {}
) {
  if (!pushBot) {
    console.log('[telegram-noop]', text)
    return
  }

  if (isMuted()) {
    console.log('[telegram-muted]', text)
    return
  }

  if (opts.dedupeKey) {
    const last = recentAlerts.get(opts.dedupeKey)
    const win = opts.dedupeWindowMs ?? 30 * 60 * 1000
    if (last && Date.now() - last < win) {
      console.log(`[telegram-dedupe] ${opts.dedupeKey}`)
      return
    }
    recentAlerts.set(opts.dedupeKey, Date.now())
  }

  try {
    await pushBot.sendMessage(CHAT_ID, text, {
      parse_mode: 'Markdown',
      ...opts.extra,
    })
  } catch (err) {
    console.error('[telegram] sendMessage failed', err)
  }
}

// 交互模式：内部新建一个 polling:true 的本地 bot，整个项目中只能调一次。
// 通常只在 worker / agent 二选一的入口里调；千万不要在两个进程里都调。
export async function setupCommands() {
  if (!BOT_TOKEN) return

  const interactiveOpts: any = { polling: true }
  if (PROXY) interactiveOpts.request = { proxy: PROXY }
  const interactiveBot = new TelegramBot(BOT_TOKEN, interactiveOpts)

  await interactiveBot.setMyCommands([
    { command: 'start', description: 'Start the bot' },
    { command: 'status', description: 'Show current monitoring status' },
    { command: 'snapshot', description: 'Get the latest data snapshot' },
    { command: 'mute', description: 'Mute alerts for 1 hour' },
    { command: 'help', description: 'Show all available commands' },
  ])

  interactiveBot.onText(/\/start/, (msg) => {
    interactiveBot.sendMessage(msg.chat.id, 'Hackcamp Alert Bot started ✅\nSend /help to see commands.')
  })

  interactiveBot.onText(/\/help/, (msg) => {
    const text = `
*Available commands:*
/status - stats since start
/snapshot - latest snapshot
/mute - mute for 1 hour
    `.trim()
    interactiveBot.sendMessage(msg.chat.id, text, { parse_mode: 'Markdown' })
  })

  interactiveBot.onText(/\/status/, async (msg) => {
    const text = `
*📊 Stats (since start)*
- Total decisions: ${botState.totalDecisions}
- Triggered alerts: ${botState.alertsTriggered}
- Last TX: ${botState.lastTxUrl || '—'}
- Mute status: ${isMuted() ? '🔇 muted' : '🔔 active'}
    `.trim()
    interactiveBot.sendMessage(msg.chat.id, text, { parse_mode: 'Markdown' })
  })

  interactiveBot.onText(/\/snapshot/, async (msg) => {
    // 数据方向：读 snapshot.json 的最后一条
    // 支付方向：没有 snapshot.json，回 botState.lastTxUrl（最近一笔 receipt 的链上链接）
    let formatted = 'No snapshot yet.'
    try {
      const arr = JSON.parse(readFileSync('../web/public/snapshot.json', 'utf8'))
      if (arr.length) formatted = '```json\n' + JSON.stringify(arr[arr.length - 1], null, 2) + '\n```'
    } catch { /* 支付方向没有这个文件，走下面的兜底 */ }
    if (formatted === 'No snapshot yet.' && botState.lastTxUrl) formatted = `Latest receipt TX: ${botState.lastTxUrl}`
    interactiveBot.sendMessage(msg.chat.id, formatted, { parse_mode: 'Markdown' })
  })

  interactiveBot.onText(/\/mute/, (msg) => {
    muteAlertsFor(60 * 60 * 1000)
    interactiveBot.sendMessage(msg.chat.id, '🔇 Alerts muted for 1 hour.')
  })

  interactiveBot.on('callback_query', async (query) => {
    if (query.data === 'mute_60') {
      muteAlertsFor(60 * 60 * 1000)
      await interactiveBot.answerCallbackQuery(query.id, { text: 'Muted for 1 hour ✅' })
    }
  })
}