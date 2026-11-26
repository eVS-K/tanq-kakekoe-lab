"use strict";

(() => {
  const { DEFAULTS, analyze } = ChangeDecision;
  const { SCENARIOS } = ChangeScenarios;
  const archived = typeof ChangeSampleScores === "undefined" ? {} : ChangeSampleScores.scores;
  const get = id => document.getElementById(id);
  const score = value => value == null ? "—" : value.toFixed(2);
  const points = value => score(value) + "点";
  const minutes = value => value == null ? "未入力" : value + "分";
  const signed = (value, formatter) => value > 0 ? "+" + formatter(value) : formatter(value);
  const dateLabel = day => day.slice(5, 10).replace("-", "/");
  const chatLabel = chat => dateLabel(chat.at) + " " + chat.at.slice(11);
  const names = { emotion: "文章", study: "勉強時間" };
  const webRuntime = window.ChangeBrowserModel;
  const localServer = !webRuntime && location.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(location.hostname);
  const nowLocal = () => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };

  let data = { chats: [], studyDays: [] };
  let draft = { data, day: nowLocal().slice(0, 10), selectedId: null };
  let activeCase = "shift";
  let day = draft.day;
  let selectedId = null;
  let editor = null;
  let thresholds = { ...DEFAULTS };
  let model = webRuntime ? "browser" : "offline";
  let busy = false;
  let nextId = 1;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(className, text, action, label) {
    const node = element("button", className, text);
    node.type = "button";
    if (label) node.setAttribute("aria-label", label);
    node.addEventListener("click", action);
    return node;
  }

  function latestChat(onDay, chats = data.chats) {
    return chats.filter(chat => chat.at.startsWith(onDay)).toSorted((a, b) => a.at.localeCompare(b.at)).at(-1)?.id ?? null;
  }

  function select(date, chatId = latestChat(date), focusKey) {
    day = date;
    selectedId = chatId;
    if (activeCase === "custom") draft = { data, day, selectedId };
    renderTimeline(focusKey);
    renderAnalysis();
  }

  function renderTimeline(focusKey) {
    get("analysis-day").value = day;
    const body = get("timeline-body");
    body.replaceChildren();
    const chatDates = new Map();
    for (const chat of data.chats.toSorted((a, b) => a.at.localeCompare(b.at))) {
      const date = chat.at.slice(0, 10);
      if (!chatDates.has(date)) chatDates.set(date, []);
      chatDates.get(date).push(chat);
    }
    const daily = new Map(data.studyDays.map(entry => [entry.day, entry.minutes]));
    const dates = [...new Set([...chatDates.keys(), ...daily.keys()])].toSorted().reverse();
    get("timeline-count").textContent = `勉強 ${data.studyDays.length}日・チャット ${data.chats.length}件`;
    if (!dates.length) {
      const cell = element("td", "empty-log", "記録はまだありません。上のボタンから追加できます。");
      cell.colSpan = 3;
      body.insertRow().append(cell);
      return;
    }
    for (const date of dates) {
      const row = body.insertRow();
      row.dataset.selected = String(date === day);
      const dateCell = element("th");
      dateCell.scope = "row";
      const dateKey = "date-" + date;
      const dateButton = button("date-button", dateLabel(date), () => select(date, latestChat(date), dateKey),
        `${dateLabel(date)}を比較する`);
      dateButton.id = dateKey;
      dateButton.setAttribute("aria-pressed", String(date === day));
      dateCell.append(dateButton);
      row.append(dateCell);

      const studyCell = row.insertCell();
      const saved = daily.get(date);
      studyCell.append(button("study-entry", minutes(saved), () => openStudy(date),
        `${dateLabel(date)}の勉強時間 ${minutes(saved)}を${saved == null ? "記録" : "編集"}`));
      const chatCell = row.insertCell();
      const items = chatDates.get(date);
      if (!items) chatCell.append(element("span", "cell-empty", "—"));
      for (const chat of items ?? []) {
        const entry = element("div", "chat-entry");
        const chatKey = "chat-" + chat.id;
        const choice = button("chat-choice", null, () => select(date, chat.id, chatKey));
        choice.id = chatKey;
        choice.setAttribute("aria-pressed", String(chat.id === selectedId));
        choice.append(element("time", "", chat.at.slice(11)), element("span", "chat-snippet", chat.text));
        entry.append(choice, button("plain-button edit-chat", "編集", () => openChat(chat),
          `${chatLabel(chat)}のチャットを編集`));
        chatCell.append(entry);
      }
    }
    if (focusKey) get(focusKey)?.focus({ preventScroll: true });
  }

  function showEmotion(emotion) {
    const { chat, axes } = emotion;
    get("chosen-label").textContent = chat ? chatLabel(chat) + " のチャット" : dateLabel(day) + " のチャット";
    get("chosen-text").textContent = chat?.text ?? "この日のチャットはありません。";
    const provenance = {
      recorded: webRuntime ? "ブラウザー版モデルの事前計算値" : "実モデルの事前計算値",
      live: "このPCでDeBERTa計算", webgpu: "このブラウザーでWebGPU計算", wasm: "このブラウザーでCPU計算"
    };
    get("provenance").textContent = chat?.scores ? provenance[chat.origin] : "スコアなし";
    get("axis-grid").innerHTML = axes.map(axis => `<div class="axis">
      <div class="axis-head"><strong>${axis.label}</strong><span>${score(axis.latest)} <small>/ 3</small></span></div>
      <progress class="axis-track" max="3" value="${axis.latest ?? 0}" aria-hidden="true"></progress>
    </div>`).join("");
    get("model-status").dataset.state = model;
    get("model-status").textContent = {
      offline: "オフライン作例", preparing: "ローカルモデル未準備", ready: "DeBERTa 接続済み",
      browser: webRuntime?.provider === "webgpu" ? "WebGPUを使用" :
        webRuntime?.provider === "wasm" ? "CPUを使用" : "ブラウザーで実行"
    }[model];
    const waiting = data.chats.filter(item => !item.scores).length;
    const run = get("run-model");
    run.hidden = model !== "ready" && model !== "browser";
    run.disabled = busy || (!waiting && !(webRuntime && chat));
    run.textContent = busy ? "DeBERTaで計算中…" : waiting
      ? `未計算の${waiting}件を数値化` : webRuntime
        ? "選んだチャットをここで数値化" : "未計算のチャットはありません";
    get("cancel-model").hidden = !webRuntime || !busy;
    const hint = get("model-hint");
    if (chat?.truncated) {
      hint.textContent = "長い文章のため、最初の128トークン（モデルが数える文章の単位）を使いました。";
    } else if (model === "ready") {
      hint.textContent = "新しいチャットを追加すると、このPCでDeBERTaを実行できます。";
    } else if (webRuntime) {
      hint.textContent = webRuntime.provider
        ? "入力したチャットはこのブラウザー内で処理します。"
        : `実行すると初回に約${webRuntime.downloadMB} MBを取得します。WebGPUを使えない端末ではCPUで試します。`;
    } else {
      hint.textContent = "自由に入力した文章を数値化するには、PCで start-model.cmd を開きます。";
    }
  }

  function flag(id, state, hit) {
    const target = get(id);
    target.dataset.hit = String(hit);
    target.textContent = state;
  }

  function showEmotionComparison(emotion) {
    const target = get("emotion-comparison");
    const detail = get("axis-details");
    const ready = emotion.state === "ready";
    detail.hidden = !ready;
    if (!ready) {
      flag("emotion-compare-state", "比較待ち", false);
      target.replaceChildren(element("p", "measure-note", {
        empty: "記録の一覧から、比較したいチャットを選びます。",
        unscored: "選んだチャットを数値化すると比較できます。",
        history: `そのチャットより前に、数値化済みのチャットがあと${2 - emotion.prior.length}件必要です。`
      }[emotion.state]));
      get("axis-table-body").replaceChildren();
      return;
    }
    const hit = emotion.size >= emotion.threshold;
    flag("emotion-compare-state", hit ? "基準に達した" : "基準より小さい", hit);
    const highlights = emotion.leading.map(axis => `<li><strong>${axis.label}</strong>
      <span>${score(axis.baseline)} <span aria-hidden="true">→</span><span class="sr-only"> から </span> ${score(axis.latest)}点</span>
      <b>${signed(axis.delta, points)}</b></li>`).join("");
    target.innerHTML = emotion.size === 0
      ? '<p class="measure-note">8項目とも以前の値と同じです（差は0.00点）。</p>'
      : `<ul class="emotion-highlights">${highlights}</ul>`;
    target.append(element("p", "measure-note", "比較したチャット " + emotion.prior.map(chatLabel).join(" ・ ")));
    get("axis-table-body").innerHTML = emotion.axes.map(axis => `<tr>
      <th scope="row">${axis.label}</th><td>${score(axis.baseline)}</td><td>${score(axis.latest)}</td>
      <td>${signed(axis.delta, points)}</td></tr>`).join("");
  }

  function showStudy(study) {
    const periods = [["前の7日間", study.previous], ["直近の7日間", study.recent]];
    get("week-comparison").innerHTML = periods.map(([label, week]) => `<div class="week">
      <h4>${label}</h4><p>${dateLabel(week.start)} 〜 ${dateLabel(week.end)}</p>
      <strong>${week.total === null ? "計算待ち" : minutes(week.total)}</strong>
      <small>${week.count} / 7日記録済み</small>
    </div>`).join("");
    const ready = study.state === "ready";
    const hit = ready && study.size >= study.threshold;
    flag("study-compare-state", ready ? (hit ? "基準に達した" : "基準より小さい") : "比較待ち", hit);
    get("study-summary").textContent = ready
      ? (study.delta === 0 ? "2つの期間の勉強時間は同じです。"
        : `前の7日間より${minutes(study.size)}${study.delta > 0 ? "長く" : "短く"}なりました。`)
      : "それぞれ7日分が埋まると、週の合計を比べられます。勉強しなかった日は0分を入れます。";
    get("week-details").innerHTML = periods.map(([label, week]) => `<div><h4>${label}</h4><dl>
      ${week.rows.map(row => `<div><dt>${dateLabel(row.day)}</dt><dd>${minutes(row.minutes)}</dd></div>`).join("")}
      </dl></div>`).join("");
  }

  function showVerdict(view) {
    const { outcome, triggered, emotion, study, available } = view;
    get("emotion-value").textContent = points(thresholds.emotion);
    get("study-value").textContent = minutes(thresholds.study);
    get("verdict").dataset.outcome = outcome;
    get("result-title").textContent = { candidate: "声かけ候補", quiet: "今回は見送り", pending: "比較待ち" }[outcome];
    get("result-date").textContent = dateLabel(day) + " の判定";
    const summary = get("result-description");
    const list = get("result-reasons");
    list.replaceChildren();
    if (outcome === "pending") {
      summary.textContent = "比べられる記録がそろうまで判定を待ちます。";
    } else if (outcome === "candidate") {
      summary.textContent = triggered.map(key => names[key]).join("と") + "の変化が、設定した基準に達しました。";
      for (const key of triggered) {
        const text = key === "emotion"
          ? `${emotion.leading.map(axis => axis.label).join("・")}の差 ${points(emotion.size)} ／ 基準 ${points(thresholds.emotion)}`
          : `1週間の勉強時間の差 ${minutes(study.size)} ／ 基準 ${minutes(thresholds.study)}`;
        list.append(element("li", "", text));
      }
    } else {
      summary.textContent = available.length === 2
        ? "文章も勉強時間も、変化は基準より小さくなりました。"
        : `${names[available[0]]}の変化は基準より小さく、${names[available[0] === "study" ? "emotion" : "study"]}は比較待ちです。`;
    }
  }

  function renderAnalysis() {
    const view = analyze(data, day, selectedId, thresholds);
    showEmotion(view.emotion);
    showEmotionComparison(view.emotion);
    showStudy(view.study);
    showVerdict(view);
  }

  function setModelMessage(message) {
    const target = get("model-message");
    target.textContent = message;
    target.hidden = !message;
  }

  function renderCase() {
    for (const option of get("scenario-grid").children) {
      option.setAttribute("aria-pressed", String(option.value === activeCase));
    }
    get("scenario-detail").textContent = activeCase === "custom"
      ? "記録を追加して試せます。作例に切り替えても、このタブ内で入力した記録に戻れます。"
      : SCENARIOS[activeCase].detail;
    renderTimeline();
    renderAnalysis();
  }

  function loadCase(key) {
    activeCase = key;
    if (key === "custom") {
      ({ data, day, selectedId } = draft);
    } else {
      const scene = SCENARIOS[key];
      day = scene.lastDay;
      const chats = scene.chats.map(chat => ({
        ...chat, scores: Object.hasOwn(archived, chat.text) ? archived[chat.text] : null, origin: "recorded"
      }));
      data = { chats, studyDays: scene.studyDays };
      selectedId = latestChat(day);
    }
    setModelMessage("");
    renderCase();
  }

  function openEditor(kind, existing) {
    editor = { kind, existing };
    const isChat = kind === "chat";
    const title = isChat ? "チャット" : "勉強時間";
    get("record-dialog-title").textContent = title + (existing ? "を編集" : "を記録");
    get("chat-fields").hidden = !isChat;
    get("study-fields").hidden = isChat;
    get("record-at").required = isChat;
    get("record-text").required = isChat;
    get("record-day").required = !isChat;
    get("record-minutes").required = !isChat;
    get("record-at").value = isChat && existing ? existing.at : day + nowLocal().slice(10);
    get("record-text").value = isChat ? existing?.text ?? "" : "";
    get("record-day").value = !isChat && existing ? existing.day : day;
    get("record-minutes").value = isChat ? "" : existing?.minutes ?? "";
    get("delete-record").hidden = !existing;
    get("editor-error").hidden = true;
    get("editor-hint").textContent = isChat
      ? "同じ日にも複数のチャットを記録できます。文章を変更した場合は、もう一度数値化できます。"
      : "この日に勉強した時間をまとめて入れます。勉強しなかった日は0分を入れてください。";
    get("record-dialog").showModal();
  }

  function openChat(chat = null) { openEditor("chat", chat); }

  function openStudy(date = day) {
    openEditor("study", data.studyDays.find(entry => entry.day === date));
    get("record-day").value = date;
  }

  function store(next, onDay, chatId = latestChat(onDay, next.chats)) {
    analyze(next, onDay, chatId, thresholds);
    data = next;
    draft = { data, day: onDay, selectedId: chatId };
    activeCase = "custom";
    day = onDay;
    selectedId = chatId;
    get("record-dialog").close();
    setModelMessage("");
    renderCase();
  }

  get("record-form").addEventListener("submit", event => {
    event.preventDefault();
    const { kind, existing } = editor;
    try {
      if (kind === "chat") {
        const at = get("record-at").value;
        const text = get("record-text").value.trim();
        const id = existing?.id ?? "user-" + nextId++;
        const saved = existing?.text === text ? existing : {};
        const entry = { ...saved, id, at, text };
        const chats = existing ? data.chats.map(chat => chat.id === id ? entry : chat) : [...data.chats, entry];
        store({ ...data, chats }, at.slice(0, 10), id);
      } else {
        const onDay = get("record-day").value;
        const entry = { day: onDay, minutes: get("record-minutes").valueAsNumber };
        const studyDays = [...data.studyDays.filter(item => item.day !== existing?.day), entry];
        store({ ...data, studyDays }, onDay, onDay === day ? selectedId : undefined);
      }
    } catch (error) {
      get("editor-error").textContent = error.message;
      get("editor-error").hidden = false;
    }
  });
  get("delete-record").addEventListener("click", () => {
    const { kind, existing } = editor;
    const updated = kind === "chat"
      ? { ...data, chats: data.chats.filter(chat => chat.id !== existing.id) }
      : { ...data, studyDays: data.studyDays.filter(entry => entry.day !== existing.day) };
    store(updated, day);
  });
  get("add-chat").addEventListener("click", () => openChat());
  get("add-study").addEventListener("click", () => openStudy());
  get("close-dialog").addEventListener("click", () => get("record-dialog").close());
  get("analysis-day").addEventListener("change", event => {
    if (event.target.value) select(event.target.value);
    else event.target.value = day;
  });

  for (const [key, scene] of Object.entries({ ...SCENARIOS, custom: { button: "自分で入力" } })) {
    const option = button("scenario-button", scene.button, () => loadCase(key));
    option.value = key;
    get("scenario-grid").append(option);
  }
  for (const key of Object.keys(DEFAULTS)) {
    const input = get(key + "-threshold");
    input.addEventListener("input", () => {
      thresholds[key] = input.valueAsNumber;
      renderAnalysis();
    });
  }
  get("reset-thresholds").addEventListener("click", () => {
    thresholds = { ...DEFAULTS };
    for (const key of Object.keys(thresholds)) get(key + "-threshold").value = thresholds[key];
    renderAnalysis();
  });

  async function inferBatch(texts, progress) {
    if (webRuntime) return webRuntime.infer(texts, progress);
    const reply = await fetch("/api/infer", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texts })
    });
    const body = await reply.json();
    if (!reply.ok) throw new Error(body.error || "モデルで計算できませんでした。");
    return { ...body, provider: "live" };
  }

  get("cancel-model").addEventListener("click", () => webRuntime?.cancel());
  get("run-model").addEventListener("click", async () => {
    const start = data.chats;
    const waiting = start.filter(chat => !chat.scores);
    const chosen = start.find(chat => chat.id === selectedId);
    if (!waiting.length && webRuntime && chosen) waiting.push(chosen);
    if (busy || !waiting.length) return;
    busy = true;
    setModelMessage(webRuntime ? "このブラウザーでDeBERTaを準備しています。" :
      "DeBERTaがこのPCでチャットを数値化しています。初回はモデルの読み込みに時間がかかることがあります。");
    renderAnalysis();
    try {
      const scoresById = new Map();
      for (let offset = 0; offset < waiting.length; offset += 30) {
        const batch = waiting.slice(offset, offset + 30);
        const { rows, provider } = await inferBatch(batch.map(chat => chat.text), message => {
          if (start === data.chats) setModelMessage(message);
        });
        if (start !== data.chats) return;
        if (!Array.isArray(rows) || rows.length !== batch.length) {
          throw new Error("モデルから返ったスコアの件数が一致しません。");
        }
        rows.forEach((row, i) => {
          if (!Array.isArray(row.scores)) throw new Error("モデルからスコアを受け取れませんでした。");
          scoresById.set(batch[i].id, { scores: row.scores, truncated: row.truncated, origin: row.provider ?? provider });
        });
      }
      const chats = start.map(chat => scoresById.has(chat.id)
        ? { ...chat, ...scoresById.get(chat.id) } : chat);
      const updated = { ...data, chats };
      analyze(updated, day, selectedId, thresholds);
      data = updated;
      if (activeCase === "custom") draft = { data, day, selectedId };
      setModelMessage(`${waiting.length}件をDeBERTaで数値化しました。`);
    } catch (error) {
      if (start === data.chats) setModelMessage(error instanceof TypeError ? "モデルの処理を開始できませんでした。" : error.message);
    } finally {
      busy = false;
      renderAnalysis();
    }
  });

  loadCase(activeCase);
  if (localServer) {
    fetch("/api/model").then(response => response.ok ? response.json() : null).then(payload => {
      if (!payload) return;
      model = payload.ready ? "ready" : "preparing";
      renderAnalysis();
    }).catch(() => {});
  }
})();
