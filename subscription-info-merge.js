/**
 * Surge 面板：机场流量信息（双向流量开关版）
 * 原作者 IBL3ND，本版给每个订阅单独加双向流量开关：
 * A_merge~E_merge 填 1 或留空 = 上传+下载都计入已用；填 0 = 只算下行。
 */
const args = {};
$argument.split("&").forEach(p => {
  const index = p.indexOf("=");
  const key = p.substring(0, index);
  const value = p.substring(index + 1);
  args[key] = decodeURIComponent(value);
});

function getResetInfo(resetDay) {
  if (!resetDay) return ""; 
  const today = new Date();
  const nowDay = today.getDate();
  const nowMonth = today.getMonth();
  const nowYear = today.getFullYear();

  let resetDate;
  if (nowDay < resetDay) {
    resetDate = new Date(nowYear, nowMonth, resetDay);
  } else {
    resetDate = new Date(nowYear, nowMonth + 1, resetDay);
  }

  const diff = Math.ceil((resetDate - today) / (1000 * 60 * 60 * 24));
  return `重置：${diff}天`;
}

function fetchInfo(url, resetDay, mergeUD) {
  return new Promise(resolve => {
    $httpClient.get({ url, headers: { "User-Agent": "Quantumult%20X/1.5.2" } }, (err, resp, body) => {
      if (err || !resp || resp.status !== 200) {
        resolve(`订阅请求失败，状态码：${resp ? resp.status : "请求错误"}`);
        return;
      }

      const data = {};
      const headerKey = Object.keys(resp.headers).find(k => k.toLowerCase() === "subscription-userinfo");
      if (headerKey && resp.headers[headerKey]) {
        resp.headers[headerKey].split(";").forEach(p => {
          const [k, v] = p.trim().split("=");
          if (k && v) data[k] = parseInt(v);
        });
      }

      // 双向流量开关：mergeUD 填 0 只算下行，填 1 或留空上传+下载都算
      const merge = String(mergeUD === undefined || mergeUD === null ? "" : mergeUD).trim() !== "0";
      const used = merge ? (data.upload || 0) + (data.download || 0) : (data.download || 0);
      const total = data.total || 0;
      const percent = total > 0 ? Math.round((used / total) * 100) : 0;

      // 统一显示格式：剩余 / 已用｜总量 / 剩余天数，数据源不同也尽量对齐
      const GB = 1024 * 1024 * 1024;
      const lines = [];
      if (total > 0) {
        lines.push(`剩余：${((total - used) / GB).toFixed(2)} GB（${merge ? "双向" : "下行"}）`);
        lines.push(`已用：${(used / GB).toFixed(2)} GB｜总量 ${(total / GB).toFixed(2)} GB（${percent}%）`);
      } else {
        // 转换链接不带 subscription-userinfo 头时，从节点名/信息节点里解析剩余流量
        const text = body || "";
        const m = text.match(/剩余流量[:：]\s*([\d.]+)\s*GB/) || text.match(/📊\s*([\d.]+)\s*GB/);
        const d = text.match(/⏳\s*(\d+)\s*D/);
        if (m) {
          lines.push(`剩余：${parseFloat(m[1]).toFixed(2)} GB（${merge ? "双向" : "下行"}）`);
          if (d) lines.push(`剩余天数：${d[1]} 天`);
        } else {
          lines.push("剩余：订阅未提供流量信息");
        }
      }

      if (data.expire) {
        const d = new Date(data.expire * 1000);
        lines.push(`到期：${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}号`);
      }

      if (resetDay) {
        lines.push(getResetInfo(resetDay));
      }

      resolve(lines.join("\n"));
    });
  });
}

// 检查是否是有效的订阅地址
function isValidUrl(url) {
  if (!url || url.trim() === "") return false;
  if (url === "#") return false;
  // 跳过所有包含"订阅"关键字的默认占位符
  if (url.includes("订阅")) return false;
  // 跳过包含"地址"关键字的默认占位符
  if (url.includes("地址")) return false;
  // 跳过"重置日"文本
  if (url.includes("重置")) return false;
  // 必须是 http 或 https 开头
  if (!url.startsWith("http://") && !url.startsWith("https://")) return false;
  return true;
}

(async () => {
  const panels = [];

  for (let i = 1; i <= 10; i++) {
    const urlKey = `url${i}`;
    const titleKey = `title${i}`;
    const resetKey = `resetDay${i}`;
    
    // 跳过无效的订阅地址
    if (!isValidUrl(args[urlKey])) {
      continue;
    }
    
    const content = await fetchInfo(args[urlKey], args[resetKey] ? parseInt(args[resetKey]) : null, args[`merge${i}`]);
    panels.push(args[titleKey] ? `机场：${args[titleKey]}\n${content}` : content);
  }

  $done({
    title: "订阅流量",
    content: panels.join("\n\n"),
    icon: "antenna.radiowaves.left.and.right.circle.fill",
    "icon-color": "#00E28F"
  });
})();