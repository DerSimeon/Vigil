import { connect } from 'node:net'

/** Minecraft: Java Edition Server List Ping (protocol "status" state). */

export function varint(n: number) {
  const out: number[] = []
  let v = n >>> 0
  do {
    let b = v & 0x7F
    v >>>= 7
    if (v) b |= 0x80
    out.push(b)
  } while (v)
  return Buffer.from(out)
}

/** Reads a VarInt at `offset`. Null when the buffer ends first (wait for more data). */
export function readVarint(buf: Buffer, offset = 0): { value: number, size: number } | null {
  let value = 0
  for (let i = 0; i < 5; i++) {
    if (offset + i >= buf.length) return null
    const b = buf[offset + i]!
    value |= (b & 0x7F) << (7 * i)
    if (!(b & 0x80)) return { value: value | 0, size: i + 1 }
  }
  throw new Error('VarInt too long')
}

const packet = (id: number, ...parts: Buffer[]) => {
  const body = Buffer.concat([varint(id), ...parts])
  return Buffer.concat([varint(body.length), body])
}
const mcString = (s: string) => Buffer.concat([varint(Buffer.byteLength(s)), Buffer.from(s)])

export function handshake(host: string, port: number) {
  const p = Buffer.alloc(2)
  p.writeUInt16BE(port)
  // Protocol -1: "any"; next state 1 = status.
  return Buffer.concat([packet(0x00, varint(-1), mcString(host), p, varint(1)), packet(0x00)])
}

/** Parses one status-response packet from the bytes so far. Null = incomplete. */
export function parseStatus(buf: Buffer): unknown | null {
  const len = readVarint(buf)
  if (!len || buf.length < len.size + len.value) return null
  let o = len.size
  const id = readVarint(buf, o)!
  if (id.value !== 0x00) throw new Error(`Unexpected packet 0x${id.value.toString(16)}`)
  o += id.size
  const strLen = readVarint(buf, o)!
  o += strLen.size
  return JSON.parse(buf.subarray(o, o + strLen.value).toString('utf8'))
}

export interface McStatus { version?: { name?: string, protocol?: number }, players?: { online?: number, max?: number }, description?: unknown }

export function pingMinecraft(host: string, port: number, timeoutMs: number) {
  return new Promise<{ status: McStatus, latencyMs: number }>((resolve, reject) => {
    const started = performance.now()
    const socket = connect({ host, port })
    let data = Buffer.alloc(0)
    const fail = (e: Error) => {
      socket.destroy()
      reject(e)
    }
    socket.setTimeout(timeoutMs, () => fail(new Error(`Timed out after ${timeoutMs} ms`)))
    socket.on('error', fail)
    socket.on('connect', () => socket.write(handshake(host, port)))
    socket.on('data', (chunk: Buffer) => {
      data = Buffer.concat([data, chunk])
      if (data.length > 1024 * 1024) return fail(new Error('Status response too large'))
      try {
        const status = parseStatus(data)
        if (status === null) return
        socket.destroy()
        resolve({ status: status as McStatus, latencyMs: Math.round(performance.now() - started) })
      } catch (e) {
        fail(e as Error)
      }
    })
    socket.on('end', () => fail(new Error('Server closed the connection')))
  })
}
