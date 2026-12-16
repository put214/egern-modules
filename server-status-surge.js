/**
 * Surge 面板：服务器状态（PPF 洛杉矶 / Evoxt 马来西亚）
 * 由「服务器状态看板」空间转换而来：经对应策略组实测延迟与出口 IP，
 * 可选填订阅链接显示流量余量。参数见模块说明。
 */
function parseArg() {
  const args = {};
  const raw = typeof $argument === "string" ? $argument : "";
  raw.split("&").forEach(p => {
    const i = p.indexOf("=");
    if (i > 0) args[p.substring(0, i)] = decodeURIComponent(p.substring(i + 1));
  });
  return args;
}
const args = parseArg();
const servers = [
  { name: args.name1 || "PPF 洛杉矶", policy: args.policy1 || "PPF", sub: args.sub1 || "" },
  { name: args.name2 || "Evoxt 马来西亚", policy: args.policy2 || "Evoxt", sub: args.sub2 || "" }
].filter(s => s.policy);

function req(opts) {
  return new Promise(resolve => {
    const t = Date.now();
    $httpClient.get(opts, (err, resp, data) => {
      resolve({ err, resp, data, ms: Date.now() - t });
    });
  });
}
async function checkServer(s) {
  const lines = [`🖥 ${s.name}（${s.policy}）`];
  const ping = await req({ url: "https://www.gstatic.com/generate_204", policy: s.policy, timeout: 10 });
  if (!ping.err && ping.resp && ping.resp.status === 204) {
    lines.push(`状态：运行中 · 延迟 ${ping.ms}ms`);
  } else {
    lines.push(`状态：连接失败${ping.resp ? "（" + ping.resp.status + "）" : ""}`);
    return lines.join("\n");
  }
  const ip = await req({ url: "http://ip-api.com/json/?lang=zh-CN&fields=query,country,city,isp", policy: s.policy, timeout: 10 });
  try {
    const d = JSON.parse(ip.data || "{}");
    if (d.query) lines.push(`出口：${d.query} ${d.country || ""} ${d.city || ""}`.trim());
  } catch (e) {}
  if (s.sub && /^https?:\/\//.test(s.sub)) {
    const r = await req({ url: s.sub, headers: { "User-Agent": "Quantumult%20X/1.5.2" }, timeout: 10 });
    const h = r.resp && r.resp.headers;
    const key = h && Object.keys(h).find(k => k.toLowerCase() === "subscription-userinfo");
    if (key) {
      const data = {};
      h[key].split(";").forEach(p => { const [k, v] = p.trim().split("="); if (k && v) data[k] = parseInt(v); });
      const GB = 1024 ** 3;
      const used = (data.upload || 0) + (data.download || 0);
      const total = data.total || 0;
      if (total > 0) lines.push(`流量：剩余 ${((total - used) / GB).toFixed(2)} GB / ${(total / GB).toFixed(0)} GB`);
      if (data.expire) {
        const d = new Date(data.expire * 1000);
        lines.push(`到期：${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
      }
    }
  }
  return lines.join("\n");
}
(async () => {
  const parts = [];
  for (const s of servers) parts.push(await checkServer(s));
  const now = new Date();
  parts.push(`更新 ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`);
  $done({ title: "服务器状态", content: parts.join("\n\n"), icon: "server.rack", "icon-color": "#0A84FF" });
})();
