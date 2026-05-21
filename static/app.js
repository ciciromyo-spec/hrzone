const STORAGE_KEY = "talentflow.candidates.v1";
const LOG_KEY = "talentflow.logs.v1";

let currentCandidate = null;
let candidates = [];
let backendAvailable = location.protocol !== "file:";
let activeView = "all";

const listEl = document.querySelector("#candidateList");
const form = document.querySelector("#candidateForm");
const feedbackForm = document.querySelector("#feedbackForm");
const quickCreateForm = document.querySelector("#quickCreateForm");
const statusEl = document.querySelector("#currentStatus");
const logsEl = document.querySelector("#logs");
const toastEl = document.querySelector("#toast");
const searchInput = document.querySelector("#searchInput");
const runtimeMode = document.querySelector("#runtimeMode");
const modal = document.querySelector("#candidateModal");
const parseModal = document.querySelector("#parseModal");
const parseTextForm = document.querySelector("#parseTextForm");
const resumeTextInput = document.querySelector("#resumeTextInput");
const selectedHint = document.querySelector("#selectedHint");
const viewTitle = document.querySelector("#viewTitle");
const viewHint = document.querySelector("#viewHint");

document.querySelector("#resumeFile").addEventListener("change", uploadResume);
document.querySelector("#newCandidateBtn").addEventListener("click", () => toggleModal(true));
document.querySelector("#parseTextBtn").addEventListener("click", () => toggleParseModal(true));
document.querySelector("#closeModalBtn").addEventListener("click", () => toggleModal(false));
document.querySelector("#closeParseModalBtn").addEventListener("click", () => toggleParseModal(false));
document.querySelector("#createFromTextBtn").addEventListener("click", () => parseTextToCandidate(true));
searchInput.addEventListener("input", renderCandidates);
form.addEventListener("submit", saveCandidate);
feedbackForm.addEventListener("submit", submitFeedback);
quickCreateForm.addEventListener("submit", createCandidate);
parseTextForm.addEventListener("submit", (event) => {
  event.preventDefault();
  parseTextToCandidate(false);
});
document.querySelectorAll("[data-action]").forEach((button) => {
  button.addEventListener("click", () => runAction(button.dataset.action));
});
document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.view));
});

bootstrap();

async function bootstrap() {
  seedIfEmpty();
  await loadCandidates();
}

async function uploadResume(event) {
  const file = event.target.files[0];
  if (!file) return;

  if (backendAvailable) {
    try {
      const data = new FormData();
      data.append("file", file);
      const candidate = await api("/api/resumes/upload", { method: "POST", body: data });
      showToast("简历已导入，请校验识别结果");
      await loadCandidates(candidate.id);
      event.target.value = "";
      return;
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
    }
  }

  const parsed = await parseLocalResume(file);
  const candidate = buildCandidate({
    ...parsed,
    name: parsed.name || file.name.replace(/\.(pdf|docx?|txt)$/i, ""),
    target_position: parsed.target_position || "待识别岗位",
    status: "待校验",
    work_experience: parsed.work_experience || `已上传简历文件：${file.name}。当前为本地运营模式，请补充候选人信息后存档。`,
  });
  saveLocalCandidate(candidate);
  addLocalLog(candidate.id, "简历导入", parsed.parse_note || `本地记录文件：${file.name}`);
  showToast(parsed.name || parsed.phone ? "已解析并存档，请校验识别结果" : "已存档；PDF/Word 完整解析请启动后端服务");
  await loadCandidates(candidate.id);
  event.target.value = "";
}

async function loadCandidates(selectId) {
  updateRuntimeMode();

  if (backendAvailable) {
    try {
      candidates = await api("/api/candidates");
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
      candidates = readLocal(STORAGE_KEY);
    }
  } else {
    candidates = readLocal(STORAGE_KEY);
  }

  renderMetrics();
  renderCandidates();

  const preferred = selectId || currentCandidate?.id || candidates[0]?.id;
  if (preferred) {
    await selectCandidate(preferred);
  } else {
    clearSelection();
  }
}

function renderCandidates() {
  const keyword = searchInput.value.trim().toLowerCase();
  applyViewCopy();
  const filtered = candidates.filter((candidate) => {
    const text = `${candidate.name} ${candidate.target_position} ${candidate.phone} ${candidate.email}`.toLowerCase();
    return matchView(candidate, activeView) && (!keyword || text.includes(keyword));
  });

  listEl.innerHTML = "";
  if (!filtered.length) {
    listEl.innerHTML = '<div class="empty-state">没有匹配的候选人。上传简历或手动新增后会自动存档。</div>';
    return;
  }

  filtered.forEach((candidate) => {
    const card = document.createElement("article");
    card.className = "candidate-card" + (currentCandidate?.id === candidate.id ? " active" : "");
    card.innerHTML = `
      <div class="avatar">${initials(candidate.name)}</div>
      <div>
        <span class="candidate-name">${escapeHtml(candidate.name || "未命名候选人")}</span>
        <span class="candidate-meta">${escapeHtml(candidate.target_position || "职位待确认")} · ${escapeHtml(candidate.phone || "电话待确认")}</span>
      </div>
      <span class="status-pill">${escapeHtml(candidate.status || "新简历")}</span>
    `;
    card.addEventListener("click", () => selectCandidate(candidate.id));
    listEl.appendChild(card);
  });
}

function setView(view) {
  activeView = view;
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  renderCandidates();
}

async function selectCandidate(id) {
  currentCandidate = backendAvailable ? await getBackendCandidate(id) : candidates.find((item) => item.id === id);
  if (!currentCandidate) return;

  selectedHint.textContent = `${currentCandidate.name || "未命名候选人"} · ${currentCandidate.target_position || "职位待确认"}`;
  statusEl.textContent = currentCandidate.status || "新简历";
  for (const [key, value] of Object.entries(currentCandidate)) {
    const field = form.elements[key];
    if (field) field.value = value ?? "";
  }

  renderCandidates();
  await loadLogs();
}

async function getBackendCandidate(id) {
  try {
    return await api(`/api/candidates/${id}`);
  } catch (error) {
    backendAvailable = false;
    updateRuntimeMode();
    return candidates.find((item) => item.id === id);
  }
}

async function saveCandidate(event) {
  event.preventDefault();
  ensureSelected();
  const payload = formPayload(form);

  if (backendAvailable) {
    try {
      currentCandidate = await api(`/api/candidates/${currentCandidate.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      showToast("候选人档案已保存");
      await loadCandidates(currentCandidate.id);
      return;
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
    }
  }

  currentCandidate = { ...currentCandidate, ...payload, updated_at: new Date().toISOString() };
  saveLocalCandidate(currentCandidate);
  addLocalLog(currentCandidate.id, "人工校验", "候选人档案已更新");
  showToast("候选人档案已保存到本地");
  await loadCandidates(currentCandidate.id);
}

async function submitFeedback(event) {
  event.preventDefault();
  ensureSelected();
  const payload = formPayload(feedbackForm);
  payload.communication_score = Number(payload.communication_score || 0);
  payload.professional_score = Number(payload.professional_score || 0);

  if (backendAvailable) {
    try {
      const result = await api(`/api/candidates/${currentCandidate.id}/feedback`, jsonOptions(payload));
      showToast(`反馈已提交，当前状态：${result.candidate_status}`);
      await loadCandidates(currentCandidate.id);
      return;
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
    }
  }

  const nextStatus = nextStatusFromFeedback(payload.stage, payload.result);
  currentCandidate = { ...currentCandidate, status: nextStatus, updated_at: new Date().toISOString() };
  saveLocalCandidate(currentCandidate);
  addLocalLog(
    currentCandidate.id,
    "面试反馈",
    `${payload.stage}：${payload.result}；沟通 ${payload.communication_score}，专业 ${payload.professional_score}；${payload.comments}`
  );
  if (payload.stage === "初面" && ["通过", "待复试"].includes(payload.result)) {
    addLocalLog(currentCandidate.id, "自动安排二面", "系统已进入二面协调状态");
  }
  showToast(`反馈已提交，当前状态：${nextStatus}`);
  await loadCandidates(currentCandidate.id);
}

async function runAction(action) {
  ensureSelected();
  const id = currentCandidate.id;

  if (action === "delete") {
    await deleteCandidate(id);
    return;
  }

  if (backendAvailable) {
    try {
      await runBackendAction(action, id);
      await loadCandidates(id);
      return;
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
    }
  }

  const actionMap = {
    push: ["已推送", "飞书推送", "模拟推送候选人卡片到招聘群"],
    "schedule-first": ["待反馈", "安排初面", "初面已安排到下一工作日 10:00"],
    offer: ["Offer 待接受", "发放 Offer", "Offer 已生成并模拟发送"],
    background: ["入职", "背调结果", "背调通过，通知 HR 办理入职"],
  };
  const [status, logAction, detail] = actionMap[action];
  currentCandidate = { ...currentCandidate, status, updated_at: new Date().toISOString() };
  saveLocalCandidate(currentCandidate);
  addLocalLog(id, logAction, detail);
  showToast(detail);
  await loadCandidates(id);
}

async function deleteCandidate(id) {
  const name = currentCandidate.name || "当前候选人";
  if (!window.confirm(`确定删除「${name}」吗？删除后会同时移除本地操作日志。`)) return;

  if (backendAvailable) {
    try {
      await api(`/api/candidates/${id}`, { method: "DELETE" });
      currentCandidate = null;
      showToast("候选人已删除");
      await loadCandidates();
      return;
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
    }
  }

  deleteLocalCandidate(id);
  currentCandidate = null;
  showToast("候选人已从本地存档删除");
  await loadCandidates();
}

async function runBackendAction(action, id) {
  if (action === "push") {
    await api(`/api/candidates/${id}/push`, jsonOptions({ feishu_user_id: "recruiting-group" }));
    showToast("飞书卡片已推送");
  }
  if (action === "schedule-first") {
    const res = await api(`/api/candidates/${id}/interviews`, jsonOptions({ stage: "初面" }));
    showToast(`初面已安排：${res.scheduled_at}`);
  }
  if (action === "offer") {
    await api(`/api/candidates/${id}/offer`, jsonOptions({
      title: form.elements.target_position.value,
      salary_range: "面议",
      expected_onboard_date: "",
    }));
    showToast("Offer 已生成并模拟发送");
  }
  if (action === "background") {
    await api(`/api/candidates/${id}/background-check`, jsonOptions({
      result: "通过",
      feedback: "背调通过，进入入职办理。",
      provider: "手动录入",
    }));
    showToast("背调已通过，已通知 HR");
  }
}

async function loadLogs() {
  if (!currentCandidate) return;
  let logs = [];

  if (backendAvailable) {
    try {
      logs = await api(`/api/candidates/${currentCandidate.id}/logs`);
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
      logs = getLocalLogs(currentCandidate.id);
    }
  } else {
    logs = getLocalLogs(currentCandidate.id);
  }

  logsEl.innerHTML = logs.length
    ? logs.map((log) => `
      <div class="timeline-item">
        <b>${escapeHtml(log.action)}</b>
        <small>${formatTime(log.created_at)}</small>
        <p>${escapeHtml(log.detail || "")}</p>
      </div>
    `).join("")
    : '<div class="empty-state">暂无操作记录，推进流程后会自动沉淀时间线。</div>';
}

async function createCandidate(event) {
  event.preventDefault();
  const payload = buildCandidate(formPayload(quickCreateForm));

  if (backendAvailable) {
    try {
      const created = await api("/api/candidates", jsonOptions(payload));
      showToast("候选人已创建");
      toggleModal(false);
      quickCreateForm.reset();
      await loadCandidates(created.id);
      return;
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
    }
  }

  saveLocalCandidate(payload);
  addLocalLog(payload.id, "新增候选人", "手动创建候选人档案");
  showToast("候选人已存档到本地");
  toggleModal(false);
  quickCreateForm.reset();
  await loadCandidates(payload.id);
}

async function parseTextToCandidate(createNew) {
  const text = resumeTextInput.value.trim();
  if (!text) {
    showToast("请先粘贴简历文本");
    return;
  }

  const parsed = keepUsefulFields(parseResumeText(text));
  if (!Object.keys(parsed).length) {
    showToast("没有抓取到有效字段，请检查粘贴内容");
    return;
  }

  if (createNew || !currentCandidate) {
    const payload = buildCandidate({
      ...parsed,
      work_experience: parsed.work_experience || text.slice(0, 900),
      status: "待校验",
    });

    if (backendAvailable) {
      try {
        const created = await api("/api/candidates", jsonOptions(payload));
        toggleParseModal(false);
        showToast("已抓取信息并新建候选人");
        await loadCandidates(created.id);
        return;
      } catch (error) {
        backendAvailable = false;
        updateRuntimeMode();
      }
    }

    saveLocalCandidate(payload);
    addLocalLog(payload.id, "文本抓取", "从粘贴的简历文本中创建候选人档案");
    toggleParseModal(false);
    showToast("已抓取信息并新建本地候选人");
    await loadCandidates(payload.id);
    return;
  }

  const payload = { ...currentCandidate, ...parsed, updated_at: new Date().toISOString() };
  if (backendAvailable) {
    try {
      currentCandidate = await api(`/api/candidates/${currentCandidate.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      toggleParseModal(false);
      showToast("已抓取信息并更新当前候选人");
      await loadCandidates(currentCandidate.id);
      return;
    } catch (error) {
      backendAvailable = false;
      updateRuntimeMode();
    }
  }

  currentCandidate = payload;
  saveLocalCandidate(currentCandidate);
  addLocalLog(currentCandidate.id, "文本抓取", "从粘贴的简历文本中更新候选人档案");
  toggleParseModal(false);
  showToast("已抓取信息并更新当前候选人");
  await loadCandidates(currentCandidate.id);
}

function renderMetrics() {
  const count = (predicate) => candidates.filter(predicate).length;
  document.querySelector("#metricTotal").textContent = candidates.length;
  document.querySelector("#metricInterview").textContent = count((item) => ["待反馈", "面试中", "待复试", "面试通过"].includes(item.status));
  document.querySelector("#metricOffer").textContent = count((item) => String(item.status).includes("Offer"));
  document.querySelector("#metricOnboard").textContent = count((item) => item.status === "入职");
  document.querySelector("#stageReview").textContent = `${count((item) => ["新简历", "待校验"].includes(item.status))} 人`;
  document.querySelector("#stagePushed").textContent = `${count((item) => item.status === "已推送")} 人`;
  document.querySelector("#stageFeedback").textContent = `${count((item) => item.status === "待反馈")} 人`;
  document.querySelector("#stageSecond").textContent = `${count((item) => item.status === "待复试")} 人`;
  document.querySelector("#stageOffer").textContent = `${count((item) => String(item.status).includes("Offer"))} 人`;
}

function matchView(candidate, view) {
  const status = candidate.status || "新简历";
  if (view === "resume") return ["新简历", "待校验", "已推送"].includes(status);
  if (view === "interview") return ["待反馈", "面试中", "待复试", "面试通过", "面试不通过"].includes(status);
  if (view === "offer") return status.includes("Offer") || status === "面试通过";
  if (view === "background") return ["入职", "背调未通过"].includes(status);
  return true;
}

function applyViewCopy() {
  const copy = {
    all: ["候选人档案", "全部招聘流程记录"],
    resume: ["简历库", "新简历、待校验和已推送候选人"],
    interview: ["面试", "初面、二面和反馈中的候选人"],
    offer: ["Offer", "面试通过和 Offer 待接受候选人"],
    background: ["背调", "入职归档和背调异常候选人"],
  };
  const [title, hint] = copy[activeView] || copy.all;
  viewTitle.textContent = title;
  viewHint.textContent = hint;
}

function clearSelection() {
  currentCandidate = null;
  form.reset();
  statusEl.textContent = "未选择";
  selectedHint.textContent = "选择候选人后开始处理";
  logsEl.innerHTML = '<div class="empty-state">暂无候选人。</div>';
}

async function api(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

function jsonOptions(payload) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
}

function formPayload(sourceForm) {
  const payload = Object.fromEntries(new FormData(sourceForm).entries());
  payload.work_years = Number(payload.work_years || 0);
  return payload;
}

function nextStatusFromFeedback(stage, result) {
  if (stage === "初面" && ["通过", "待复试"].includes(result)) return "待复试";
  if (stage === "二面" && ["通过", "建议录用"].includes(result)) return "面试通过";
  if (result === "淘汰") return "面试不通过";
  return "面试中";
}

function buildCandidate(payload = {}) {
  const now = new Date().toISOString();
  return {
    id: payload.id || Date.now(),
    name: payload.name || "",
    gender: payload.gender || "",
    phone: payload.phone || "",
    email: payload.email || "",
    target_position: payload.target_position || "",
    education: payload.education || payload.highest_degree || "",
    highest_degree: payload.highest_degree || "",
    work_years: Number(payload.work_years || 0),
    work_experience: payload.work_experience || "",
    status: payload.status || "待校验",
    push_status: payload.push_status || "未推送",
    created_at: payload.created_at || now,
    updated_at: now,
  };
}

async function parseLocalResume(file) {
  const extension = file.name.split(".").pop().toLowerCase();
  let text = "";
  let parseNote = `本地记录文件：${file.name}`;

  if (extension === "txt") {
    text = await file.text();
    parseNote = `已在浏览器本地解析 TXT 简历：${file.name}`;
  } else if (extension === "pdf") {
    text = await readPdfTextFallback(file);
    parseNote = text
      ? `已用浏览器本地方式尝试解析 PDF：${file.name}`
      : `已存档 PDF：${file.name}。完整 PDF 解析需通过后端 pdfplumber。`;
  } else if (extension === "docx") {
    text = await readDocxText(file);
    parseNote = text
      ? `已在浏览器本地解析 DOCX 简历：${file.name}`
      : `已存档 DOCX：${file.name}。如未解析，请通过后端 python-docx 处理。`;
  } else if (extension === "doc") {
    parseNote = `已存档 DOC 简历：${file.name}。旧版 DOC 解析需通过后端或先另存为 DOCX。`;
  }

  return { ...parseResumeText(text), parse_note: parseNote };
}

async function readPdfTextFallback(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const limit = Math.min(bytes.length, 2_000_000);
  for (let index = 0; index < limit; index += 1) {
    const code = bytes[index];
    binary += code >= 32 && code <= 126 ? String.fromCharCode(code) : " ";
  }
  return binary
    .replace(/\\([()\\])/g, "$1")
    .replace(/\s+/g, " ")
    .slice(0, 12000);
}

async function readDocxText(file) {
  try {
    const buffer = await file.arrayBuffer();
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const central = findZipCentralDirectory(view);
    if (!central) return "";

    let offset = central.offset;
    for (let index = 0; index < central.entries; index += 1) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const compression = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const localHeaderOffset = view.getUint32(offset + 42, true);
      const name = decodeBytes(bytes.slice(offset + 46, offset + 46 + nameLength));

      if (name === "word/document.xml") {
        const localNameLength = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
        const compressed = bytes.slice(dataStart, dataStart + compressedSize);
        const xmlBytes = compression === 0 ? compressed : await inflateRaw(compressed);
        return docxXmlToText(decodeBytes(xmlBytes));
      }

      offset += 46 + nameLength + extraLength + commentLength;
    }
  } catch (error) {
    return "";
  }
  return "";
}

function findZipCentralDirectory(view) {
  for (let offset = view.byteLength - 22; offset >= Math.max(0, view.byteLength - 66000); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      return {
        entries: view.getUint16(offset + 10, true),
        offset: view.getUint32(offset + 16, true),
      };
    }
  }
  return null;
}

async function inflateRaw(bytes) {
  if (!("DecompressionStream" in window)) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function decodeBytes(bytes) {
  return new TextDecoder("utf-8").decode(bytes);
}

function docxXmlToText(xml) {
  return xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseResumeText(text) {
  const normalized = String(text || "")
    .replace(/\r/g, "\n")
    .replace(/[|｜]/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  const lines = normalized.split(/\n| {2,}/).map((line) => line.trim()).filter(Boolean);
  const joined = lines.join("\n");
  const phone = firstMatch(/(?:手机|电话|联系方式|联系电话)?[:：\s]*(?:\+?86[-\s]?)?(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})(?!\d)/, joined).replace(/[\s-]/g, "");
  const email = firstMatch(/(?:邮箱|Email|E-mail)?[:：\s]*([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/i, joined);
  const gender = firstMatch(/(?:性别|Gender)[:：\s]*(男|女)|\b(男|女)\b/, joined);
  const highest_degree = detectDegree(joined);
  const work_years = detectWorkYears(joined);
  const name = detectName(lines, phone, email);
  const target_position = cleanField(firstMatch(/(?:求职意向|应聘职位|目标职位|期望职位|期望岗位|应聘岗位|职位)[:：\s]*([^\n]{2,50})/, joined));
  const education = extractTextSection(joined, ["教育经历", "教育背景", "学历信息", "学历"], ["工作经历", "工作经验", "项目经历", "个人优势", "自我评价"]);
  const work_experience = extractTextSection(joined, ["工作经历", "工作经验", "履历"], ["项目经历", "教育经历", "教育背景", "个人优势", "自我评价"]) || joined.slice(0, 800);

  return { name, gender, phone, email, highest_degree, work_years, target_position, education, work_experience };
}

function firstMatch(pattern, text) {
  const match = String(text || "").match(pattern);
  if (!match) return "";
  return match.slice(1).find(Boolean) || match[0] || "";
}

function detectDegree(text) {
  return ["博士", "硕士", "研究生", "本科", "大专", "高中", "中专"].find((degree) => text.includes(degree)) || "";
}

function detectWorkYears(text) {
  const explicit = text.match(/(\d+(?:\.\d+)?)\s*年(?:工作经验|经验|以上)|(?:工作年限|工作经验)[:：\s]*(\d+(?:\.\d+)?)/);
  if (explicit) return Number(explicit[1] || explicit[2]);
  const years = [...text.matchAll(/(20\d{2}|19\d{2})[./年-]/g)].map((match) => Number(match[1]));
  return years.length >= 2 ? Math.max(...years) - Math.min(...years) : 0;
}

function detectName(lines, phone, email) {
  const labelMatch = firstMatch(/(?:姓名|Name)[:：\s]*([\u4e00-\u9fa5A-Za-z]{2,12})/, lines.join("\n"));
  if (labelMatch) return labelMatch;
  for (const line of lines.slice(0, 10)) {
    if ((phone && line.includes(phone)) || (email && line.includes(email))) continue;
    const compact = line.replace(/\s+/g, "");
    if (/^[\u4e00-\u9fa5A-Za-z]{2,8}$/.test(compact)) return compact;
  }
  return "";
}

function extractTextSection(text, starts, ends) {
  const startsAt = starts.map((start) => text.indexOf(start)).filter((index) => index >= 0);
  if (!startsAt.length) return "";
  const start = Math.min(...startsAt);
  const tail = text.slice(start);
  const endAt = ends.map((end) => tail.indexOf(end)).filter((index) => index > 0);
  return tail.slice(0, endAt.length ? Math.min(...endAt) : 1000).trim();
}

function cleanField(value) {
  return String(value || "")
    .replace(/^[：:\s]+/, "")
    .replace(/\s*(?:手机|电话|联系方式|邮箱|Email|E-mail|工作年限|学历)[:：].*$/i, "")
    .replace(/\s{2,}.*/, "")
    .trim();
}

function keepUsefulFields(parsed) {
  return Object.fromEntries(
    Object.entries(parsed).filter(([, value]) => {
      if (typeof value === "number") return value > 0;
      return String(value || "").trim().length > 0;
    })
  );
}

function saveLocalCandidate(candidate) {
  const items = readLocal(STORAGE_KEY);
  const index = items.findIndex((item) => item.id === candidate.id);
  if (index >= 0) items[index] = candidate;
  else items.unshift(candidate);
  writeLocal(STORAGE_KEY, items);
}

function deleteLocalCandidate(id) {
  writeLocal(STORAGE_KEY, readLocal(STORAGE_KEY).filter((item) => item.id !== id));
  writeLocal(LOG_KEY, readLocal(LOG_KEY).filter((log) => log.candidate_id !== id));
}

function addLocalLog(candidateId, action, detail) {
  const logs = readLocal(LOG_KEY);
  logs.unshift({
    id: Date.now(),
    candidate_id: candidateId,
    action,
    detail,
    created_at: new Date().toISOString(),
  });
  writeLocal(LOG_KEY, logs);
}

function getLocalLogs(candidateId) {
  return readLocal(LOG_KEY).filter((log) => log.candidate_id === candidateId);
}

function readLocal(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "[]");
  } catch (error) {
    return [];
  }
}

function writeLocal(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function seedIfEmpty() {
  if (readLocal(STORAGE_KEY).length) return;
  const sample = buildCandidate({
    id: 10001,
    name: "张三",
    gender: "男",
    phone: "13800000000",
    email: "zhangsan@example.com",
    target_position: "高级后端工程师",
    highest_degree: "本科",
    education: "本科 · 计算机科学与技术",
    work_years: 5,
    work_experience: "公司A 负责招聘系统服务端建设 3 年；公司B 负责数据平台与自动化流程 2 年。",
    status: "待校验",
  });
  saveLocalCandidate(sample);
  addLocalLog(sample.id, "样例档案", "首次打开系统，已创建一条演示候选人记录。");
}

function toggleModal(open) {
  modal.hidden = !open;
}

function toggleParseModal(open) {
  parseModal.hidden = !open;
  if (open) {
    resumeTextInput.focus();
  }
}

function updateRuntimeMode() {
  runtimeMode.textContent = backendAvailable ? "后端联机" : "本地存档";
}

function ensureSelected() {
  if (!currentCandidate) {
    showToast("请先选择候选人");
    throw new Error("No candidate selected");
  }
}

function initials(name) {
  const text = String(name || "候选").trim();
  return text.slice(0, 2).toUpperCase();
}

function formatTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString();
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  setTimeout(() => toastEl.classList.remove("show"), 2600);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
