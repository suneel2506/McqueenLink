
import {
  methodNotAllowed,
  sendError,
} from '../_lib/http.js'

import { requireAgent } from '../_lib/agentAuth.js'

function validNumber(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return Number.isFinite(value) && value >= min && value <= max
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return methodNotAllowed(res, ['POST'])
  }

  try {
    const agent = await requireAgent(req)
    const body = req.body || {}

    const {
      hostname,
      os,
      agentVersion,
      cpuPercent,
      memoryTotalBytes,
      memoryUsedBytes,
      diskTotalBytes,
      diskUsedBytes,
      temperatureCelsius,
      uptimeSeconds,
      pendingCount,
    } = body

    if (
      !validNumber(cpuPercent, 0, 100) ||
      !validNumber(memoryTotalBytes, 0) ||
      !validNumber(memoryUsedBytes, 0) ||
      !validNumber(diskTotalBytes, 1) ||
      !validNumber(diskUsedBytes, 0) ||
      !validNumber(uptimeSeconds, 0) ||
      !validNumber(pendingCount, 0) ||
      memoryUsedBytes > memoryTotalBytes ||
      diskUsedBytes > diskTotalBytes ||
      (temperatureCelsius !== null &&
        temperatureCelsius !== undefined &&
        !validNumber(temperatureCelsius, -20, 150))
    ) {
      return res.status(400).json({
        error: 'Invalid device metrics.',
      })
    }

    const now = new Date().toISOString()

    await agent.ref.set({
      device_id: agent.deviceId,
      device_name: 'Mcqueen',
      hostname: String(hostname || 'Mcqueen').slice(0, 100),
      operating_system: String(os || 'Linux').slice(0, 100),
      agent_version: String(agentVersion || '1.0.0').slice(0, 30),

      status: 'online',
      last_seen_at: now,

      cpu_percent: cpuPercent,
      memory_total_bytes: memoryTotalBytes,
      memory_used_bytes: memoryUsedBytes,

      total_bytes: diskTotalBytes,
      used_bytes: diskUsedBytes,

      temperature_celsius: temperatureCelsius ?? null,
      uptime_seconds: uptimeSeconds,
      pending_count: Math.floor(pendingCount),

      updated_at: now,
    }, { merge: true })

    return res.status(200).json({
      ok: true,
      timestamp: now,
    })
  } catch (error) {
    return sendError(res, error)
  }
}
