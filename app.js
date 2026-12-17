"use strict";

(() => {
  const { AXES, DEFAULTS, EMOTION_RULE, analyze } = ChangeDecision;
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
  let inspectedAxis = null;
  const records = PersonalRecords.open(() => window.localStorage, analyze);
  let storageNotice = "";
  let personalChanged = false;
  const changedCases = new Map();
  const checkIns = ChangeCheckIn.makeCheckIn();
  let currentCheckIn;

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

  const sourceLabels = new Map([
    ["recorded", "作例の事前計算"], ["webgpu", "WebGPU"], ["wasm", "CPU"], ["live", "PC版"]
  ]);

  function sourceCounts(rows) {
    const counts = new Map();
    for (const row of rows) {
      const name = sourceLabels.get(row.origin) ?? "計算方法不明";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return Array.from(counts, ([name, n]) => `${name} ${n}件`).join("・");
  }

  if (webRuntime) {
    for (const node of document.querySelectorAll(".web-only")) node.hidden = false;
    get("model-panel").classList.add("web-panel");
    const check = get("check-gpu");
    check.addEventListener("click", async () => {
      check.disabled = true;
      const result = get("gpu-check-result");
      result.textContent = "このブラウザーでWebGPUを確認しています…";
      try {
        const adapter = await navigator.gpu?.requestAdapter();
        result.textContent = adapter
          ? "WebGPUを使える可能性があります。実際に使った方法は実行後に表示します。"
          : "WebGPUを利用できる環境が見つかりません。実行するとCPUでの計算を試します。";
      } catch {
        result.textContent = "WebGPUの対応を確認できませんでした。実行時にもう一度確認します。";
      } finally {
        check.disabled = false;
      }
    });
  }

  function showEmotion(emotion) {
    const { chat, axes } = emotion;
    get("chosen-label").textContent = chat ? chatLabel(chat) + " のチャット" : dateLabel(day) + " のチャット";
    get("chosen-text").textContent = chat?.text ?? "この日のチャットはありません。";
    const provenance = { recorded: "実モデルの事前計算値", live: "このPCでDeBERTa計算" };
    get("provenance").textContent = chat?.scores
      ? ((!webRuntime && provenance[chat.origin]) || sourceLabels.get(chat.origin) || "計算方法不明") : "スコアなし";
    get("truncated-note").hidden = !chat?.truncated;
    get("axis-grid").innerHTML = axes.map(axis => `<div class="axis">
      <div class="axis-head"><strong>${axis.label}</strong><span>${score(axis.selected)} <small>/ 3</small></span></div>
      <progress class="axis-track" max="3" value="${axis.selected ?? 0}" aria-hidden="true"></progress>
    </div>`).join("");
    get("model-status").dataset.state = model;
    get("model-status").textContent = {
      offline: "オフライン作例", preparing: "ローカルモデル未準備", ready: "DeBERTa 接続済み",
      browser: "LLMで声かけ ↓"
    }[model];
    const waiting = data.chats.filter(item => !item.scores).length;
    const run = get("run-model");
    run.hidden = model !== "ready" && model !== "browser";
    run.disabled = busy || (!waiting && !(webRuntime && chat));
    run.textContent = busy ? "DeBERTaで計算中…" : webRuntime
      ? (webRuntime.provider === "wasm" ? "CPUで実行" : "WebGPU優先で実行")
      : waiting ? `未計算の${waiting}件を数値化` : "未計算のチャットはありません";
    get("cancel-model").hidden = !webRuntime || !busy;
    const hint = get("model-hint");
    if (model === "ready") {
      hint.textContent = "新しいチャットを追加すると、このPCでDeBERTaを実行できます。";
    } else if (webRuntime) {
      get("gpu-check").hidden = busy || Boolean(webRuntime.provider);
      get("choose-input").hidden = Boolean(waiting || chat);
      hint.textContent = waiting ? `未計算のチャット${waiting}件を数値化します。`
        : chat ? "上のチャット1件を再計算します。" : "計算する文章がありません。";
      const note = get("download-note");
      note.hidden = false;
      note.textContent = (webRuntime.provider ? "モデルは読み込み済みです。" :
        `初回実行時に約${webRuntime.downloadMB} MBを取得します。`) + "入力文は外部に送信しません。";
      const used = [...emotion.earlier.days, ...emotion.recent.days].flatMap(row => row.chats);
      get("score-sources").textContent = (used.length ? "比較対象の内訳　" + sourceCounts(used) :
        "比較に使える点数はまだありません。") +
        (emotion.unscored ? `（未計算の${emotion.unscored}件は除外）` : "");
    } else {
      hint.textContent = "自由に入力した文章を数値化するには、PCで start-model.cmd を開きます。";
    }
  }

  function flag(id, state, hit) {
    const target = get(id);
    target.dataset.hit = String(hit);
    target.textContent = state;
  }

  const rangeLabel = range => `${dateLabel(range.start)}〜${dateLabel(range.end)}`;
  const hasCoverage = emotion => emotion.state === "ready";

  function axisCondition(axis, emotion) {
    if (!hasCoverage(emotion)) return "日数待ち";
    if (axis.hit) return "両方満たした";
    const enoughDifference = Math.abs(axis.delta) >= emotion.threshold;
    if (enoughDifference) return "続いた日数が不足";
    return "点数の差が不足";
  }

  function showAxisEvidence(emotion) {
    const index = inspectedAxis ?? emotion.focus;
    const axis = emotion.axes[index];
    get("detail-axis").value = index;
    const evidence = get("axis-evidence");
    evidence.replaceChildren();
    if (hasCoverage(emotion)) {
      evidence.append(element("p", "calculation-line",
        `${axis.label}の変化　最近 ${score(axis.latest)} − 以前 ${score(axis.baseline)} ＝ ${signed(axis.delta, points)}`));
      const required = emotion.minMatching;
      const direction = axis.delta > 0 ? "上がった" : axis.delta < 0 ? "下がった" : "変化した";
      evidence.append(element("p", "measure-note", axis.delta
        ? `以前の値より ${points(emotion.dailyThreshold)} 以上${direction}日は ${axis.matchingDays.length}日。必要なのは ${required}日です（最低3日、かつ最近の記録の3分の2以上）。`
        : "最近と以前の点数が同じなので、続いた変化としては数えません。"));
    }
    const columns = element("div", "day-columns");
    for (const [label, period] of [["以前の21日", emotion.earlier], ["最近の7日", emotion.recent]]) {
      const column = element("div", "day-column");
      column.append(element("h4", "", `${label}　${rangeLabel(period)}`));
      const list = element("ul", "daily-points");
      for (const entry of period.days) {
        const item = element("li");
        const point = entry.scores[index];
        const counted = axis.matchingDays?.includes(entry.day);
        const marker = period === emotion.recent && hasCoverage(emotion) ? (counted ? " · 数えた日" : "") : "";
        const daily = element("strong", "", `${dateLabel(entry.day)}　${points(point)}${marker}`);
        const values = entry.chats.map(chat => score(chat.scores[index])).join(" / ");
        item.append(daily, element("span", "", `その日の${entry.count}件　${values}`));
        list.append(item);
      }
      column.append(period.days.length ? list : element("p", "measure-note", "点数のある日はありません。"));
      columns.append(column);
    }
    evidence.append(columns);
  }

  function showEmotionComparison(emotion) {
    const { recent, earlier, hit, axes, threshold, unscored } = emotion;
    const target = get("emotion-comparison");
    const ready = hasCoverage(emotion);
    flag("emotion-compare-state", !ready ? "比較待ち" : hit.length ? "変化が続いた" : "今回は条件未満", hit.length > 0);
    target.replaceChildren(element("p", "period-line",
      `以前 ${rangeLabel(earlier)}（${earlier.days.length}日分） ／ 最近 ${rangeLabel(recent)}（${recent.days.length}日分）`));
    const focus = axes[emotion.focus];
    const summary = ready
      ? `${focus.label}は ${score(focus.baseline)}点から${score(focus.latest)}点へ。点数の差は ${points(Math.abs(focus.delta))}（基準 ${points(threshold)}）、同じ方向の日は ${focus.matchingDays.length}日（必要 ${emotion.minMatching}日）です。`
      : `比較には、以前に${EMOTION_RULE.minEarlier}日分、最近に${EMOTION_RULE.minRecent}日分以上の数値化済みチャットが必要です。`;
    target.append(element("p", "measure-note", summary));
    if (unscored) target.append(element("p", "measure-note", `数値化前のチャット${unscored}件は計算から外しています。`));
    if (emotion.chat) target.append(element("p", "measure-note", `${chatLabel(emotion.chat)}までのチャットで計算しています。`));
    get("axis-table-body").innerHTML = axes.map(axis => `<tr><th scope="row">${axis.label}</th>
      <td>${score(axis.baseline)}</td><td>${score(axis.latest)}</td><td>${ready ? signed(axis.delta, points) : "—"}</td>
      <td>${ready ? axis.matchingDays.length + "日" : "—"}</td><td>${axisCondition(axis, emotion)}</td></tr>`).join("");
    showAxisEvidence(emotion);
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
    get("study-formula").textContent = ready
      ? `直近 ${minutes(study.recent.total)} − 前の7日間 ${minutes(study.previous.total)} ＝ ${signed(study.delta, minutes)}。差の大きさ ${minutes(study.size)} を基準 ${minutes(study.threshold)} と比べます。`
      : `前の7日間はあと${7 - study.previous.count}日、直近の7日間はあと${7 - study.recent.count}日です。`;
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
    get("decision-evidence").replaceChildren(
      element("li", "", `文章　${!hasCoverage(emotion) ? "比較に必要な日数を待ちます。" :
        emotion.hit.length ? emotion.hit.map(axis => axis.label).join("・") + "が点数と日数の条件を満たしました。" :
          "点数と続いた日数の両方を満たした項目はありません。"}`),
      element("li", "", `勉強時間　${study.state !== "ready" ? "両方の週に7日分の記録が必要です。" :
        `差は${minutes(study.size)}、基準は${minutes(study.threshold)}です。`}`),
      element("li", "", "文章か勉強時間のどちらかで条件を満たすと候補になります。"));
    if (outcome === "pending") {
      summary.textContent = "比べられる記録がそろうまで判定を待ちます。";
    } else if (outcome === "candidate") {
      summary.textContent = triggered.map(key => names[key]).join("と") + "の変化が、設定した基準に達しました。";
      for (const key of triggered) {
        const text = key === "emotion"
          ? `${emotion.hit.map(axis => axis.label).join("・")}で、点数と日数の条件を満たしました。`
          : `1週間の勉強時間の差 ${minutes(study.size)} ／ 基準 ${minutes(thresholds.study)}`;
        list.append(element("li", "", text));
      }
    } else {
      summary.textContent = available.length === 2
        ? "文章も勉強時間も、候補になる条件を満たしませんでした。"
        : `${names[available[0]]}は候補になる条件を満たさず、${names[available[0] === "study" ? "emotion" : "study"]}は比較待ちです。`;
    }
  }

  function renderAnalysis() {
    const view = analyze(data, day, selectedId, thresholds);
    showEmotion(view.emotion);
    showEmotionComparison(view.emotion);
    showStudy(view.study);
    showVerdict(view);
    currentCheckIn = checkIns.show(activeCase, day, ChangeCheckIn.cueFor(view));
    const pause = window.ChangeLLM?.show(currentCheckIn, activeCase, day, selectedId, view);
    get("check-in").hidden = !currentCheckIn || pause;
    get("check-in-paused").hidden = !pause;
    const message = get("check-in-text");
    if (message.textContent !== (currentCheckIn?.text ?? "")) message.textContent = currentCheckIn?.text ?? "";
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
    renderRecordSaving();
    renderTimeline();
    renderAnalysis();
  }

  function loadCase(key) {
    activeCase = key;
    inspectedAxis = null;
    if (key === "custom") {
      ({ data, day, selectedId } = draft);
    } else if (changedCases.has(key)) {
      ({ data, day, selectedId } = changedCases.get(key));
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
    day = onDay;
    selectedId = chatId;
    rememberChanges();
    get("record-dialog").close();
    setModelMessage("");
    renderCase();
  }

  function rememberChanges() {
    const snapshot = { data, day, selectedId };
    if (activeCase === "custom") {
      draft = snapshot;
      personalChanged = true;
      storageNotice = "";
      renderRecordSaving();
    } else {
      changedCases.set(activeCase, snapshot);
    }
  }

  function renderRecordSaving() {
    get("personal-save").hidden = activeCase !== "custom";
    get("delete-personal").hidden = !records.hasSaved;
    get("storage-state").textContent = storageNotice || (personalChanged ? "このタブに未保存の変更があります。" :
      records.hasSaved ? "このブラウザーに保存済みです。" : "このタブだけに記録しています。");
  }

  function handleStorage(action, message) {
    try {
      action();
      storageNotice = message;
    } catch (error) {
      storageNotice = error.message?.startsWith("別のタブ")
        ? error.message : "このブラウザーに保存できませんでした。入力はこのタブに残っています。";
    }
    renderRecordSaving();
  }

  get("save-personal").addEventListener("click", () => handleStorage(() => {
    records.save(draft);
    personalChanged = false;
  }, "このブラウザーに保存しました。"));
  get("delete-personal").addEventListener("click", () => {
    if (!window.confirm("このブラウザーに保存したコピーを削除します。今開いている記録は、このタブに残ります。")) return;
    handleStorage(() => {
      records.clear();
      personalChanged = false;
    }, "保存したコピーを削除しました。このタブだけに記録しています。");
  });

  get("record-form").addEventListener("submit", event => {
    event.preventDefault();
    const { kind, existing } = editor;
    try {
      if (kind === "chat") {
        const at = get("record-at").value;
        const text = get("record-text").value.trim();
        let id = existing?.id;
        if (!id) {
          do { id = "user-" + nextId++; } while (data.chats.some(chat => chat.id === id));
        }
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
  for (const [index, label] of AXES.entries()) {
    const option = element("option", "", label);
    option.value = index;
    get("detail-axis").append(option);
  }
  get("detail-axis").addEventListener("change", event => {
    inspectedAxis = Number(event.target.value);
    showAxisEvidence(analyze(data, day, selectedId, thresholds).emotion);
  });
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

  get("dismiss-check-in").addEventListener("click", () => {
    if (!currentCheckIn) return;
    checkIns.dismiss(currentCheckIn);
    renderAnalysis();
    get("result-title").focus();
  });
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
      rememberChanges();
      setModelMessage(webRuntime ? "今回の実行が完了しました。 " + sourceCounts(scoresById.values()) +
        (webRuntime.provider === "wasm" ? "　WebGPUが使えなかったため、CPUで計算しました。" : "")
        : `${waiting.length}件をDeBERTaで数値化しました。`);
    } catch (error) {
      if (start === data.chats) setModelMessage(error instanceof TypeError ? "モデルの処理を開始できませんでした。" : error.message);
    } finally {
      busy = false;
      renderAnalysis();
    }
  });

  try {
    const saved = records.read();
    if (saved) {
      draft = saved;
      activeCase = "custom";
    }
  } catch {
    storageNotice = "保存した記録を読み込めませんでした。";
  }
  get("llm-demo")?.addEventListener("click", () => {
    loadCase(activeCase === "shift" ? "study" : "shift");
    get("llm").scrollIntoView();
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
