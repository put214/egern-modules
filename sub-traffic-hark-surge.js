/**
 * Surge 面板：订阅流量监控 · Hark 改版（适配自 Egern 版 sub-traffic-hark-v3）
 * 最多 4 个订阅：剩余/已用（双向流量开关）、今日已用、7 天用量、到期与重置、节点数
 * 参数在模块里填写：SUB1_URL/SUB1_NAME/SUB1_RESET_DAY/SUB1_TOTAL_GB/SUB1_MERGE_UD … SUB4_*
 * SUBx_MERGE_UD 填 1 或留空=双向流量（上传+下载都算），填 0=只算下行
 */
function parseArgument() {
  try { return JSON.parse(typeof $argument === 'string' ? $argument : '{}'); } catch (e) { return {}; }
}
const ctx = {
  env: parseArgument(),
  http: {
    get(url, opts) {
      opts = opts || {};
      return new Promise((resolve, reject) => {
        $httpClient.get({ url, headers: opts.headers || {}, timeout: Math.ceil((opts.timeout || 8000) / 1000), 'auto-redirect': opts.redirect !== 'manual' }, (error, response, data) => {
          if (error) return reject(new Error(String(error)));
          resolve({ status: response.status, headers: response.headers || {}, text: async () => data || '' });
        });
      });
    }
  },
  storage: {
    getJSON(k) { const v = $persistentStore.read(k.replace(/[^A-Za-z0-9_.-]/g, '_')); return v ? JSON.parse(v) : null; },
    setJSON(k, v) { $persistentStore.write(JSON.stringify(v), k.replace(/[^A-Za-z0-9_.-]/g, '_')); }
  }
};

function hashString(value) {
  let hash = 5381;
  for (let i = 0; i < value.length; i += 1) hash = ((hash << 5) + hash) ^ value.charCodeAt(i);
  return (hash >>> 0).toString(36);
}

function storageKey(url) {
  return `egern.subscription.traffic.v1.${hashString(url)}`;
}

function readHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const target = String(name).toLowerCase();
  const matchedKey = Object.keys(headers).find(key => key.toLowerCase() === target);
  return matchedKey ? headers[matchedKey] : '';
}

function parseUserInfo(raw) {
  const values = {};
  String(raw || '').split(';').forEach(part => {
    const index = part.indexOf('=');
    if (index < 1) return;
    const key = part.slice(0, index).trim().toLowerCase();
    const value = Number(part.slice(index + 1).trim());
    if (Number.isFinite(value)) values[key] = value;
  });
  const pick = (...keys) => { for (const k of keys) if (Number.isFinite(values[k])) return Math.max(0, values[k]); return null; };
  let upload = pick('upload', 'up', 'uploaded');
  let download = pick('download', 'down', 'downloaded');
  let total = pick('total', 'plan', 'quota');
  let used = pick('used', 'usage');
  let remaining = pick('remaining', 'remain', 'left', 'balance');
  if (upload == null && download == null && total == null && used == null && remaining == null) return null;
  if (used == null && (upload != null || download != null)) used = (upload || 0) + (download || 0);
  if (total == null && used != null && remaining != null) total = used + remaining;
  if (remaining == null && total != null && used != null) remaining = Math.max(0, total - used);
  if (used == null && total != null && remaining != null) used = Math.max(0, total - remaining);
  const unlimited = total === 0;
  if (unlimited) remaining = Infinity;
  const expireValue = Number(values.expire || values.expires || values.expiry) || 0;
  const expireAt = expireValue > 1000000000000 ? expireValue : expireValue * 1000;
  return { upload, download, total, used, remaining, unlimited, expireAt, source: 'header', _explicit: { upload: upload != null, download: download != null, total: total != null, used: pick('used', 'usage') != null, remaining: pick('remaining', 'remain', 'left', 'balance') != null } };
}

function unitBytes(value, unit) {
  const powers = { B: 0, KB: 1, MB: 2, GB: 3, TB: 4, PB: 5 };
  const power = powers[String(unit || '').toUpperCase()];
  if (power == null) return null;
  return Number(value) * (1024 ** power);
}

function parseBodyInfo(body) {
  const source = String(body || '').replace(/\\u([0-9a-fA-F]{4})/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
  const grab = re => { const m = source.match(re); return m ? unitBytes(m[1], m[2]) : null; };
  const expireMatch = source.match(/(?:有效期|到期(?:时间)?|过期(?:时间)?)[：:\s]*([12]\d{3}[-/.]\d{1,2}[-/.]\d{1,2})/i);
  let remaining = grab(/(?:剩余(?:流量)?|可用(?:流量)?|流量剩余)[：:\s]*([0-9]+(?:\.[0-9]+)?)\s*(PB|TB|GB|MB|KB|B)/i);
  let total = grab(/(?:总(?:流量|量)|套餐流量|流量总量)[：:\s]*([0-9]+(?:\.[0-9]+)?)\s*(PB|TB|GB|MB|KB|B)/i);
  let used = grab(/(?:已用(?:流量)?|已使用|用量)[：:\s]*([0-9]+(?:\.[0-9]+)?)\s*(PB|TB|GB|MB|KB|B)/i);
  const upload = grab(/(?:上传(?:流量)?|上行(?:流量)?)[：:\s]*([0-9]+(?:\.[0-9]+)?)\s*(PB|TB|GB|MB|KB|B)/i);
  const download = grab(/(?:下载(?:流量)?|下行(?:流量)?)[：:\s]*([0-9]+(?:\.[0-9]+)?)\s*(PB|TB|GB|MB|KB|B)/i);
  if (used == null && (upload != null || download != null)) used = (upload || 0) + (download || 0);
  if (remaining == null && total != null && used != null) remaining = Math.max(0, total - used);
  if (total == null && remaining != null && used != null) total = remaining + used;
  if (used == null && total != null && remaining != null) used = Math.max(0, total - remaining);
  if (remaining == null && used == null && total == null) return null;
  let expireAt = 0;
  if (expireMatch) {
    const parsed = new Date(`${expireMatch[1].replace(/[/.]/g, '-')}T23:59:59`);
    if (!Number.isNaN(parsed.getTime())) expireAt = parsed.getTime();
  }
  return { upload, download, total, used, remaining, unlimited: false, expireAt, partial: !Number.isFinite(total), source: 'body' };
}

function mergeTraffic(headerData, bodyData) {
  if (!headerData) return bodyData;
  if (!bodyData) return headerData;
  const out = { ...bodyData, ...headerData };
  for (const k of ['upload', 'download', 'total', 'used', 'remaining', 'expireAt']) {
    if (!Number.isFinite(out[k]) && Number.isFinite(bodyData[k])) out[k] = bodyData[k];
    else if (k !== 'expireAt' && headerData._explicit && !headerData._explicit[k] && Number.isFinite(bodyData[k])) out[k] = bodyData[k];
  }
  if (!Number.isFinite(out.used) && (Number.isFinite(out.upload) || Number.isFinite(out.download))) out.used = (out.upload || 0) + (out.download || 0);
  if (!Number.isFinite(out.remaining) && Number.isFinite(out.total) && Number.isFinite(out.used)) out.remaining = Math.max(0, out.total - out.used);
  return out;
}

// ---------------------------------------------------------------------------
// Node-count detection
// ---------------------------------------------------------------------------

function base64ToString(base64) {
  const cleaned = String(base64).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!cleaned) return '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const char = cleaned[i];
    if (char === '=') break;
    const index = alphabet.indexOf(char);
    if (index < 0) continue;
    buffer = (buffer << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output += String.fromCharCode((buffer >> bits) & 0xFF);
    }
  }
  return output;
}

const NODE_PROTOCOLS = [
  'vmess://', 'vless://', 'trojan://', 'hysteria2://', 'hysteria://',
  'hy2://', 'tuic://', 'ssr://', 'ss://', 'snell://', 'anytls://', 'wireguard://', 'wg://', 'socks5://', 'socks://', 'http://', 'https://'
];

function countProtocolLinks(text) {
  if (!text) return 0;
  let total = 0;
  for (const protocol of NODE_PROTOCOLS) {
    const re = protocol.startsWith('http') || protocol.startsWith('socks') ? new RegExp(`^\\s*${protocol}`, 'gm') : new RegExp(`(^|[^A-Za-z])${protocol}`, 'g');
    const matches = text.match(re);
    if (matches) total += matches.length;
  }
  return total;
}

function countClashProxies(text) {
  const flow = text.match(/^proxies:\s*\[([\s\S]*?)\]\s*$/m);
  if (flow) { const m = flow[1].match(/name:/g); return m ? m.length : 0; }
  const startMatch = text.match(/^proxies:[ \t]*(#.*)?$/m);
  if (!startMatch) return 0;
  const rest = text.slice(startMatch.index + startMatch[0].length);
  // 顶格 "- name:" 也属于 proxies 列表，只在遇到下一个顶级键时结束
  const endMatch = rest.match(/\n[^\s#\-][^\n]*:/);
  const section = endMatch ? rest.slice(0, endMatch.index) : rest;
  const nameMatches = section.match(/(^|\n)\s*-\s*(\{\s*)?['"]?name['"]?\s*:/g);
  return nameMatches ? nameMatches.length : 0;
}

// Surge / Loon / Quantumult X 等文本格式
function countSurgeLike(text) {
  let n = 0;
  const surge = text.match(/^\s*[^#;\n=]+=\s*(ss|ssr|vmess|vless|trojan|snell|tuic|hysteria2?|wireguard|anytls|socks5(-tls)?|https?)\s*,/gim);
  if (surge) n += surge.length;
  const qx = text.match(/^\s*(shadowsocks|vmess|vless|trojan|http|socks5)\s*=\s*[^,\n]+,/gim);
  if (qx) n += qx.length;
  return n;
}

function countNodes(bodyText) {
  if (!bodyText) return 0;
  const raw = String(bodyText);

  const direct = countProtocolLinks(raw);
  if (direct > 0) return direct;

  const clash = countClashProxies(raw);
  if (clash > 0) return clash;

  const surge = countSurgeLike(raw);
  if (surge > 0) return surge;

  const trimmed = raw.trim();
  if (trimmed.length > 20 && /^[A-Za-z0-9+/=_\-\s]+$/.test(trimmed)) {
    const decoded = base64ToString(trimmed);
    const decodedCount = countProtocolLinks(decoded) || countSurgeLike(decoded);
    if (decodedCount > 0) return decodedCount;
  }

  return 0;
}

async function fetchSubscription(ctx, url, customUA) {
  const userAgents = [...new Set([
    customUA,
    'clash.meta',
    'clash-verge/v2.2.3',
    'v2rayN/6.42',
    'Surge/5.0',
    'Quantumult%20X/1.5.0',
    'mihomo/1.18.10',
    'Shadowrocket/2070'
  ].filter(Boolean))];

  const extract = async response => {
    const headerData = parseUserInfo(readHeader(response?.headers, 'subscription-userinfo'));
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      bodyText = '';
    }
    const status = Number(response?.status || 0);
    if (!headerData && (status >= 400 || /访问被拒绝|IP\s*未授权|信任\s*IP/.test(bodyText))) {
      const m = bodyText.match(/当前\s*IP[：:]\s*(?:<[^>]+>\s*)*([0-9a-fA-F.:]+)/);
      denied = /IP\s*未授权|信任\s*IP/.test(bodyText)
        ? `机场拒绝：当前 IP${m ? ' ' + m[1] : ''} 未授权，去机场用户中心添加信任 IP`
        : `机场拒绝访问（HTTP ${status}），检查订阅链接是否失效`;
      return { traffic: null, nodeCount: 0 };
    }
    return {
      traffic: mergeTraffic(headerData, parseBodyInfo(bodyText)),
      nodeCount: countNodes(bodyText)
    };
  };

  let bestNodeCount = 0;
  let denied = '';
  let succeeded = false;
  let foundTraffic = null;

  const deadline = Date.now() + 18000; // 总时长上限，避免超过脚本 30 秒超时
  for (const userAgent of userAgents) {
    if (succeeded && Date.now() > deadline) break;
    try {
      const response = await ctx.http.get(url, {
        timeout: 8000,
        redirect: 'manual',
        headers: { 'User-Agent': userAgent, 'Cache-Control': 'no-cache', Pragma: 'no-cache' }
      });
      succeeded = true;

      if (foundTraffic && bestNodeCount > 0) break;
      const direct = await extract(response);
      bestNodeCount = Math.max(bestNodeCount, direct.nodeCount);
      if (direct.traffic && !foundTraffic) foundTraffic = direct.traffic;
      if (foundTraffic && bestNodeCount > 0) return { traffic: foundTraffic, nodeCount: bestNodeCount };
      if (foundTraffic) continue; // 有流量但没数出节点：换个客户端 UA 再取一次正文

      const location = readHeader(response.headers, 'location');
      if (location && response.status >= 300 && response.status < 400) {
        const target = new URL(location, url).toString();
        const redirected = await ctx.http.get(target, {
          timeout: 8000,
          redirect: 'follow',
          headers: { 'User-Agent': userAgent, 'Cache-Control': 'no-cache', Pragma: 'no-cache' }
        });
        const final = await extract(redirected);
        bestNodeCount = Math.max(bestNodeCount, final.nodeCount);
        if (final.traffic && !foundTraffic) foundTraffic = final.traffic;
        if (foundTraffic && bestNodeCount > 0) return { traffic: foundTraffic, nodeCount: bestNodeCount };
      }
    } catch {
      // Try the next common subscription client identity.
    }
  }

  if (!succeeded) throw new Error('订阅请求失败，请检查链接或网络');
  if (!foundTraffic && !bestNodeCount && denied) throw new Error(denied);
  return { traffic: foundTraffic, nodeCount: bestNodeCount };
}


// ---------------------------------------------------------------------------
// 多订阅配置
// ---------------------------------------------------------------------------

const MAX_SUBS = 4;

function parseMerge(v) { const t = String(v == null ? '' : v).trim().toLowerCase(); if (!t) return true; return !['0','false','no','off','否','不合并','分开'].includes(t); }

function splitList(v) {
  return String(v || '').split(/\s*[|\n]\s*/).map(s => s.trim()).filter(Boolean);
}

function readSubs(ctx) {
  const env = ctx.env || {};
  const subs = [];
  // 方式一：SUB1_URL … SUB4_URL，各自可配名称/总量/重置日
  for (let i = 1; i <= MAX_SUBS; i += 1) {
    const url = String(env[`SUB${i}_URL`] || '').trim();
    if (!url) continue;
    subs.push({
      url,
      name: String(env[`SUB${i}_NAME`] || '').trim() || `订阅 ${i}`,
      planGB: String(env[`SUB${i}_TOTAL_GB`] || '').trim(),
      resetDay: String(env[`SUB${i}_RESET_DAY`] || '').trim(),
      mergeUD: parseMerge(env[`SUB${i}_MERGE_UD`]),
    });
  }
  // 方式二（兼容原版）：SUBSCRIPTION_URL 里用 | 或换行分隔多个地址，名称/重置日同样用 | 对应
  const urls = splitList(env.SUBSCRIPTION_URL);
  const names = splitList(env.SUBSCRIPTION_NAME);
  const resets = splitList(env.RESET_DAY);
  const totals = splitList(env.PLAN_TOTAL_GB);
  const merges = splitList(env.MERGE_UD);
  urls.forEach((url, i) => {
    if (subs.some(s => s.url === url)) return;
    subs.push({
      url,
      name: names[i] || (urls.length === 1 && names[0]) || `订阅 ${subs.length + 1}`,
      planGB: totals[i] || totals[0] || '',
      resetDay: resets[i] || (urls.length === 1 ? resets[0] : '') || '',
      mergeUD: parseMerge(merges[i] != null ? merges[i] : (urls.length === 1 ? merges[0] : '')),
    });
  });
  return subs.slice(0, MAX_SUBS);
}

function applyPlanTotal(sub, traffic) {
  const planGB = sub.planGB ? Number(sub.planGB) : 100;
  if (!traffic || Number.isFinite(traffic.total) || !Number.isFinite(planGB) || planGB <= 0) return traffic;
  const total = planGB * (1024 ** 3);
  return { ...traffic, total, used: Math.max(0, total - traffic.remaining), partial: false, totalEstimated: true };
}

function applyMergeMode(sub, traffic) {
  if (!traffic || sub.mergeUD !== false || !Number.isFinite(traffic.download)) return traffic;
  const used = traffic.download;
  const remaining = traffic.unlimited ? Infinity : Number.isFinite(traffic.total) ? Math.max(0, traffic.total - used) : traffic.remaining;
  return { ...traffic, used, remaining };
}

function dayKey(d) {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

// 今日已用：每天第一次刷新记下剩余量作为起点
function todayUsed(ctx, key, traffic) {
  if (!traffic || traffic.unlimited || !Number.isFinite(traffic.remaining)) return null;
  const k = `${key}.day`;
  const today = dayKey(new Date());
  let snap = null;
  try { snap = ctx.storage?.getJSON(k); } catch {}
  if (!snap || snap.date !== today || traffic.remaining > snap.start + 1048576) {
    snap = { date: today, start: traffic.remaining };
    try { ctx.storage?.setJSON(k, snap); } catch {}
  }
  const used = Math.max(0, snap.start - traffic.remaining);
  // 近 7 天每日用量历史
  const hk = `${key}.hist`;
  let hist = {};
  try { hist = ctx.storage?.getJSON(hk) || {}; } catch {}
  hist[today] = used;
  const keep = {};
  for (let i = 0; i < 8; i++) { const d = dayKey(new Date(Date.now() - i * 86400000)); if (hist[d] != null) keep[d] = hist[d]; }
  try { ctx.storage?.setJSON(hk, keep); } catch {}
  return used;
}

function readHist(ctx, key) {
  let hist = {};
  try { hist = ctx.storage?.getJSON(`${key}.hist`) || {}; } catch {}
  const arr = [];
  for (let i = 6; i >= 0; i--) { const d = dayKey(new Date(Date.now() - i * 86400000)); arr.push(hist[d] == null ? null : hist[d]); }
  return arr; // 旧 → 今天
}

async function loadOne(ctx, sub) {
  const key = `egern.subscription.hark.v2.${hashString(sub.url)}`;
  const ua = String(ctx.env?.SUBSCRIPTION_USER_AGENT || '').trim();
  try {
    const fetched = await fetchSubscription(ctx, sub.url, ua);
    let prev = null;
    try { prev = ctx.storage?.getJSON(key); } catch {}
    // 本次没数到节点时沿用上次成功数到的节点数
    if (!(fetched.nodeCount > 0) && prev?.nodeCount > 0) fetched.nodeCount = prev.nodeCount;
    // 上次有流量、这次没拿到：别用「仅节点」覆盖，走缓存并提示
    if (!fetched.traffic && prev?.traffic) throw new Error('本次机场未返回用量，显示上次数据');
    if (fetched.traffic) {
      const result = { mode: 'live', traffic: applyMergeMode(sub, applyPlanTotal(sub, fetched.traffic)), nodeCount: fetched.nodeCount, updatedAt: Date.now() };
      ctx.storage?.setJSON(key, result);
      const today = todayUsed(ctx, key, result.traffic);
      return { ...sub, ...result, today, hist: readHist(ctx, key) };
    }
    if (fetched.nodeCount > 0) {
      const result = { mode: 'nodesOnly', nodeCount: fetched.nodeCount, updatedAt: Date.now() };
      ctx.storage?.setJSON(key, result);
      return { ...sub, ...result };
    }
    throw new Error('订阅未返回可识别的流量信息');
  } catch (error) {
    const msg = String(error?.message || error || '加载失败');
    const cached = ctx.storage?.getJSON(key);
    if (cached && (cached.traffic || cached.nodeCount)) {
      if (cached.traffic) cached.traffic = applyMergeMode(sub, cached.traffic);
      const today = cached.traffic ? todayUsed(ctx, key, cached.traffic) : null;
      return { ...sub, ...cached, mode: 'stale', error: msg, today, hist: readHist(ctx, key) };
    }
    return { ...sub, mode: 'error', error: msg };
  }
}

async function loadAll(ctx) {
  const subs = readSubs(ctx);
  if (!subs.length) return [];
  return Promise.all(subs.map(s => loadOne(ctx, s)));
}

// ---------------------------------------------------------------------------
// 计算
// ---------------------------------------------------------------------------

function daysUntil(ts) {
  if (!ts) return null;
  return Math.ceil((ts - Date.now()) / 86400000);
}

function nextReset(resetDayStr) {
  const resetDay = Number(resetDayStr);
  if (!resetDayStr || !Number.isFinite(resetDay) || resetDay < 1 || resetDay > 31) return null;
  const now = new Date();
  const last = (y, m) => new Date(y, m + 1, 0).getDate();
  let y = now.getFullYear(), m = now.getMonth();
  let d = Math.min(resetDay, last(y, m));
  if (now.getDate() > d) { m += 1; if (m > 11) { m = 0; y += 1; } d = Math.min(resetDay, last(y, m)); }
  const target = new Date(y, m, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return { days: Math.max(0, Math.round((target - today) / 86400000)), date: target.getTime() };
}

function combinedUsed(t) { return t && Number.isFinite(t.used) ? t.used : null; }
function sumCombined(list) { return list.reduce((a, s) => a + (s.traffic && Number.isFinite(s.traffic.used) ? s.traffic.used : 0), 0); }
function udText(s) { const t = s.traffic; if (!t) return '双向流量 --'; if (s.mergeUD !== false) return `双向流量 ${combinedUsed(t) == null ? '--' : fmtBytes(combinedUsed(t))}`; return `下行用量 ${Number.isFinite(t.download) ? fmtBytes(t.download) : '--'}`; }
function sumUdText(list) { return `已用合计 ${fmtBytes(sumCombined(list))}`; }

function pctLeft(t) {
  if (!t || t.unlimited || !Number.isFinite(t.total) || t.total <= 0) return null;
  return Math.max(0, Math.min(1, t.remaining / t.total));
}

function fmtBytes(bytes, decimals = 2) {
  if (!Number.isFinite(bytes)) return '不限量';
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const v = bytes / (1024 ** i);
  const d = i === 0 ? 0 : v >= 100 ? Math.min(1, decimals) : decimals;
  return `${v.toFixed(d).replace(/\.?0+$/, '')} ${units[i]}`;
}

function splitBytes(bytes) {
  const s = fmtBytes(bytes);
  const k = s.lastIndexOf(' ');
  return k > 0 ? { n: s.slice(0, k), u: s.slice(k + 1) } : { n: s, u: '' };
}

function fmtDate(ts) {
  if (!ts) return '长期有效';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtTime(ts) {
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// 月底/重置/到期 中最近的一个，用于算「日均可用」
function dailyBudget(s) {
  const t = s.traffic;
  if (!t || t.unlimited || !Number.isFinite(t.remaining)) return null;
  const cands = [];
  const r = nextReset(s.resetDay);
  if (r) cands.push(Math.max(1, r.days));
  const e = daysUntil(t.expireAt);
  if (e != null && e > 0) cands.push(e);
  if (!cands.length) return null;
  return t.remaining / Math.min(...cands);
}

// 按近 7 天（不含今天）平均用量预测还能用多少天
function forecast(s) {
  const t = s.traffic;
  if (!t || t.unlimited || !Number.isFinite(t.remaining)) return { text: '不限量', color: C.ok };
  const past = (s.hist || []).slice(0, 6).filter(v => v != null && v > 0);
  const vals = past.length ? past : (s.today > 0 ? [s.today] : []);
  if (!vals.length) return { text: '用量统计中…', color: C.dim };
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const days = Math.floor(t.remaining / avg);
  const r = nextReset(s.resetDay);
  const e = daysUntil(t.expireAt);
  const limit = Math.min(...[r ? r.days : Infinity, e != null ? e : Infinity]);
  if (days > 999) return { text: '按近期速度 充足', color: C.ok };
  if (Number.isFinite(limit) && days >= limit) return { text: `预计够用 ${days} 天 ✓`, color: C.ok };
  if (Number.isFinite(limit)) return { text: `约 ${days} 天用完 · 早于重置`, color: C.warn };
  return { text: `预计还能用 ${days} 天`, color: days <= 7 ? C.warn : C.ok };
}

function status(s) {
  if (s.mode === 'error') return { label: '失败', color: C.fail };
  if (s.mode === 'stale') return { label: '缓存', color: C.warn };
  if (s.mode === 'nodesOnly') return { label: '节点', color: C.accent };
  const t = s.traffic;
  const days = daysUntil(t.expireAt);
  const p = pctLeft(t);
  if ((!t.unlimited && t.remaining <= 0) || (days != null && days <= 0)) return { label: '已到期', color: C.fail };
  if ((p != null && p <= 0.2) || (days != null && days <= 7)) return { label: '偏低', color: C.warn };
  return { label: '正常', color: C.ok };
}

// ---------------------------------------------------------------------------
// 视觉：iOS 液态玻璃
// ---------------------------------------------------------------------------

const PALETTE = ['#BF5AF2', '#0A84FF', '#30D158', '#FF9F0A'];

const C = {
  text: { light: '#000000', dark: '#FFFFFF' },
  dim:  { light: '#3C3C4399', dark: '#EBEBF599' },
  glass: { light: '#FFFFFFA6', dark: '#FFFFFF1A' },
  accent: '#BF5AF2',
  ok: '#30D158',
  warn: '#FF9F0A',
  fail: '#FF453A',
};


// ---------------------------------------------------------------------------
// Surge 面板渲染（纯文本）
// ---------------------------------------------------------------------------
function bar(p) {
  if (p == null || !Number.isFinite(p)) return '';
  const n = Math.round(Math.max(0, Math.min(1, p)) * 10);
  return '▓'.repeat(n) + '░'.repeat(10 - n);
}
function subText(s) {
  const st = status(s);
  const lines = [`● ${s.name} · ${st.label}`];
  const t = s.traffic;
  if (s.mode === 'error') { lines.push(`  ${s.error || '加载失败'}`); return lines.join('\n'); }
  if (!t) { lines.push(`  节点 ${s.nodeCount || 0} 个 · 未返回流量信息`); return lines.join('\n'); }
  const p = pctLeft(t);
  if (t.unlimited) lines.push('  不限量');
  else lines.push(`  剩余 ${fmtBytes(t.remaining)}${Number.isFinite(t.total) ? ` / ${fmtBytes(t.total)}` : ''}${p != null ? `  ${bar(p)} ${Math.round(p * 100)}%` : ''}`);
  lines.push(`  ${udText(s)}${s.today != null ? ` · 今日 ${fmtBytes(s.today)}` : ''}`);
  const hist = (s.hist || []).filter(v => v != null);
  if (hist.length > 1) lines.push(`  近7天 ${hist.map(v => fmtBytes(v, 1)).join(' / ')}`);
  const fc = forecast(s);
  if (fc && fc.text) lines.push(`  ${fc.text}`);
  const reset = nextReset(s.resetDay);
  const expDays = daysUntil(t.expireAt);
  const tail = [];
  if (reset) tail.push(`${reset.days} 天后重置`);
  if (t.expireAt) tail.push(`${fmtDate(t.expireAt)} 到期${expDays != null ? `（${expDays} 天）` : ''}`);
  if (s.nodeCount) tail.push(`节点 ${s.nodeCount}`);
  if (tail.length) lines.push(`  ${tail.join(' · ')}`);
  if (s.mode === 'stale') lines.push(`  ⚠ 本次刷新失败，显示缓存：${s.error || ''}`);
  return lines.join('\n');
}
(async () => {
  try {
    const list = await loadAll(ctx);
    if (!list.length) {
      $done({ title: '订阅流量', content: '还没填订阅链接\n在模块参数里填 SUB1_URL（必填），最多 4 个', icon: 'chart.pie.fill', 'icon-color': '#FF9500' });
      return;
    }
    const title = String(ctx.env.WIDGET_TITLE || '').trim() || '订阅流量';
    const content = list.map(subText).join('\n\n') + `\n\n更新 ${fmtTime(Date.now())}`;
    const worst = list.some(s => status(s).label === '已到期' || status(s).label === '失败') ? '#FF3B30'
      : list.some(s => status(s).label === '偏低' || status(s).label === '缓存') ? '#FF9500' : '#34C759';
    $done({ title, content, icon: 'chart.pie.fill', 'icon-color': worst });
  } catch (e) {
    $done({ title: '订阅流量', content: `加载失败：${String(e && e.message || e)}`, icon: 'chart.pie.fill', 'icon-color': '#FF3B30' });
  }
})();
