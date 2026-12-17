(() => {
  // <define:__LLM_INPUTS__>
  var define_LLM_INPUTS_default = { prompts: { prompt: "高校生向けの学習記録アプリです。表示する声かけ本文だけを、自然な日本語の1〜2文、55文字以内で書いてください。答えなくてもよい軽い問いを一つまで使えます。気持ち・原因・事情を推測せず、評価や指示をしないでください。記録の監視や分析について触れず、絵文字と引用符は使わないでください。", shortPrompt: "高校生の学習アプリに載せる一言を書いて。質問を一つだけ、40文字以内。話し言葉で、問いかけは全角の？で終える。気持ちや原因の推測、説教、アドバイス、前置き、引用符は入れない。", examples: [{ role: "user", content: "場面：学習しやすい場所を振り返る。声かけの質問を一つだけ書いて。" }, { role: "assistant", content: "最近、勉強しやすい場所はあった？" }, { role: "user", content: "場面：少し前の英語の勉強を振り返る。声かけの質問を一つだけ書いて。" }, { role: "assistant", content: "この前の英語の勉強、どんな感じだった？" }] }, scenes: { text: "記録に変化があり、最近の勉強を振り返る提案をする", "less-study": "週の勉強時間が短くなった。今週の勉強を振り返る提案をする", "more-study": "週の勉強時間が長くなった。今週の過ごし方を振り返る提案をする", both: "最近の記録と学習時間に変化。思い当たることがあれば振り返る提案をする" } };

  // context.js
  var subjects = /英語|数学|国語|物理|化学|生物|地学|社会|歴史|日本史|世界史|地理|情報|古文|漢文|体育|音楽|美術|英単語|単語|漢字|文法|作文|読書|面接|授業|発表会|吹奏楽|文化祭|体育祭|部活|発音|練習|模試|試験|小テスト|テスト|宿題|課題|復習|予習|問題集|問題|証明|実験|レポート|発表|受験勉強|受験|進路|勉強|通学|休憩/u;
  var compound = new RegExp("(?:" + subjects.source + ")の(?:発表会|準備|練習|年号|覚え方|解き方|勉強法|宿題|課題|テスト|復習|予習|勉強|レポート|問題|作文|グラフ)", "u");
  function topic(chat) {
    if (!chat) return "今週の勉強";
    const phrase = chat.match(compound);
    if (phrase) return phrase[0];
    if (/問題が解けた|問題が解けて/.test(chat)) return "解けた問題";
    return chat.match(subjects)?.[0] || "最近のこと";
  }
  var clean = (value) => value.trim().replaceAll("<", "＜").replaceAll(">", "＞");
  function fromView({ emotion, study }) {
    const chat = clean(emotion.chat?.text ?? "");
    const axis = emotion.axes[emotion.focus];
    const pause = /(?:休む|休みたい|寝る|のんびりしたい|聞かないで|話しかけないで|話したくない|そっとして|ほっといて|返事はいらない)(?:ね|よ|な|です|ください|ほしい|でね|たい|[。、！!？?…\s]|$)/u.test(chat);
    return {
      chat,
      subject: topic(chat),
      pause,
      study: study.state === "ready" ? [study.previous.total, study.recent.total] : null,
      emotion: axis?.hit ? [axis.label, axis.baseline, axis.latest] : null
    };
  }
  function lines({ chat, study, emotion }) {
    const result = {};
    if (chat) result.chat = "本人の言葉：" + JSON.stringify(clean(chat));
    if (study) {
      const [before, after] = study;
      result.study = "週の勉強時間：" + before + "分→" + after + "分（" + (before === after ? "変化なし" : Math.abs(after - before) + "分" + (after < before ? "減少" : "増加")) + "）";
    }
    if (emotion) {
      const [name, before, after] = emotion;
      result.emotion = "文章の「" + name + "」の推定点：" + before.toFixed(2) + "→" + after.toFixed(2) + "（本人の気持ちは不明）";
    }
    return result;
  }
  function prompt(record, mode, prompts) {
    const item = (role, content) => ({ role, content });
    if (mode === "old") return [
      item("system", prompts.shortPrompt),
      ...prompts.examples,
      item("user", "場面：" + clean(record.scene) + "。声かけの質問を一つだけ書いて。")
    ];
    if (mode === "free") return [item("system", prompts.prompt), item("user", clean(record.scene))];
    const data = lines(record);
    const context = [mode === "raw" && data.chat, data.study, data.emotion].filter(Boolean).join("\n");
    return [
      item("system", "短い声かけを書きます。話題の言葉を変えずに、話してみる？と誘ってください。一文だけ。" + (context ? "\n参考（引用不要）\n" + context : "")),
      item("user", "話題：読書"),
      item("assistant", "読書のこと、少し話してみる？"),
      item("user", "話題：部活の練習"),
      item("assistant", "部活の練習のこと、よかったら話してみる？"),
      item("user", "話題：テスト"),
      item("assistant", "テストのこと、ちょっと話してみる？"),
      item("user", "話題：" + clean(record.subject))
    ];
  }

  // llm.js
  window.ChangeLLM = (() => {
    const { prompts, scenes } = define_LLM_INPUTS_default;
    const script = document.currentScript.src;
    const workerURL = new URL("./llm-worker.js", script);
    workerURL.search = new URL(script).search;
    const get = (id) => document.getElementById("llm-" + id);
    const scene = get("scene");
    const status = get("status");
    const mode = get("mode");
    const legacy = () => ["old", "free"].includes(mode.value);
    let worker, checking = false, pending, key, original, ready = false, record;
    function messages(which) {
      if (!record) return [];
      const variant = which === "a" ? "offer" : mode.value;
      return prompt({
        chat: record.chat,
        scene: get("old").value,
        subject: scene.value,
        study: variant !== "only" && get("study").checked ? record.study : null,
        emotion: variant !== "only" && get("emotion").checked ? record.emotion : null
      }, variant, prompts);
    }
    function controls() {
      const busy = Boolean(pending);
      for (const which of ["a", "b"]) {
        const empty = which === "b" && legacy() ? !get("old").value.trim() : !scene.value.trim();
        get("run-" + which).disabled = busy || checking || empty;
        get("run-" + which).textContent = pending === which ? "生成を準備・実行中…" : "WebGPUで生成する " + which.toUpperCase();
      }
      get("state").textContent = busy ? ready ? "生成中" : "準備・生成中" : ready ? "WebGPUで読み込み済み" : "WebGPU専用";
      get("stop").hidden = !worker;
      get("stop").textContent = busy ? "中止" : "モデルを解放";
      get("check").hidden = Boolean(worker);
      get("check").disabled = checking;
      scene.disabled = get("reset").disabled = mode.disabled = get("old").disabled = get("inputs").disabled = busy;
    }
    function stop(message) {
      worker?.terminate();
      worker = pending = null;
      ready = false;
      status.textContent = message;
      controls();
    }
    function clearAnswers(onlyB = false) {
      get("original").hidden = !legacy();
      get("mode-note").textContent = {
        raw: "Aの情報に、選んだチャット1件を加えます。",
        only: "Aと同じ指示で、勉強時間と点数を外します。",
        old: "以前の場面と会話例で質問を作ります。",
        free: "以前の場面から会話例なしで書きます。"
      }[mode.value];
      for (const which of ["a", "b"]) {
        if (onlyB && which === "a") continue;
        get(which).querySelector(".llm-response").hidden = true;
        get(which).querySelector(".llm-output").textContent = "";
      }
      get("prompts").replaceChildren();
      for (const which of ["a", "b"]) {
        const label = document.createElement("h4");
        label.textContent = which.toUpperCase();
        get("prompts").append(label);
        for (const message of messages(which)) {
          const p = document.createElement("p");
          const role = { system: "指示", user: "入力", assistant: "会話例の返答" }[message.role];
          p.textContent = role + "　" + message.content;
          get("prompts").append(p);
        }
      }
      status.textContent = ready ? "同じモデルを使って、続けて試せます。" : "";
      controls();
    }
    function run(which) {
      if (pending || checking || !key || get("run-" + which).disabled) return;
      pending = which;
      const area = get(which);
      area.querySelector(".llm-response").hidden = true;
      status.textContent = ready ? "生成しています…" : "WebGPUを確認しています…";
      try {
        worker ??= new Worker(workerURL, { type: "module" });
        const instance = worker;
        instance.onerror = () => {
          if (worker === instance) stop("実行用ファイルを読み込めませんでした。ページを再読み込みして試してください。");
        };
        instance.onmessage = ({ data }) => {
          if (worker !== instance || !pending) return;
          if (data.type === "progress") {
            status.textContent = data.text;
            get("run-" + which).textContent = data.text.includes("MB") ? data.text : "生成を準備・実行中…";
            return;
          }
          if (data.type === "error") {
            stop(data.text);
            return;
          }
          if (data.type !== "done") return;
          const text = data.text.trim();
          area.querySelector(".llm-output").textContent = text || "（本文の出力なし）";
          const length = [...text].length;
          const max = which === "b" && legacy() ? mode.value === "old" ? 40 : 55 : Infinity;
          area.querySelector(".llm-time").textContent = "WebGPU · " + (data.ms / 1e3).toFixed(2) + "秒 · " + length + "文字" + (length > max ? "（指定より長い）" : "") + (data.limit ? " · 出力上限に到達" : "");
          area.querySelector(".llm-response").hidden = false;
          ready = true;
          pending = null;
          status.textContent = which.toUpperCase() + "の生成が完了しました。ボタンの下に結果があります。";
          controls();
        };
        instance.postMessage(messages(which));
        controls();
      } catch {
        stop("ブラウザーでLLMを開始できませんでした。");
      }
    }
    get("run-a").addEventListener("click", () => run("a"));
    get("run-b").addEventListener("click", () => run("b"));
    get("stop").addEventListener("click", () => stop(pending ? "生成を中止しました。" : "モデルを解放しました。"));
    scene.addEventListener("input", () => clearAnswers());
    get("inputs").addEventListener("change", () => clearAnswers());
    mode.addEventListener("change", () => clearAnswers(true));
    get("old").addEventListener("input", () => clearAnswers(true));
    function reset() {
      scene.value = record?.subject ?? "";
      get("old").value = original;
      const data = record ? lines(record) : {};
      for (const field of ["study", "emotion"]) {
        get(field).checked = Boolean(data[field]);
        get(field).disabled = !data[field];
        get(field + "-text").textContent = data[field] || (field === "study" ? "勉強時間は14日分がそろうと使えます" : "変化の条件を満たす感情項目はありません");
      }
      get("chat-text").textContent = record?.chat ? "Bで追加できる本文　" + record.chat : "この日に選択中のチャットはありません。";
      mode.querySelector('[value="raw"]').disabled = !record?.chat;
      mode.value = record?.chat ? "raw" : "old";
      get("pause").hidden = !record?.pause;
      clearAnswers();
    }
    get("reset").addEventListener("click", reset);
    get("check").addEventListener("click", async () => {
      checking = true;
      controls();
      status.textContent = "WebGPUを確認中…";
      try {
        const adapter = await navigator.gpu?.requestAdapter();
        status.textContent = adapter?.features.has("shader-f16") ? "必要なWebGPU機能を確認しました。まだモデルは取得していません。" : "必要なWebGPU機能（shader-f16）を確認できません。対応PCの新しいChromeやEdgeで試してください。";
      } catch {
        status.textContent = "このブラウザーでは対応を確認できませんでした。";
      } finally {
        checking = false;
        controls();
      }
    });
    return {
      show(card, caseId, day, selectedId, view) {
        const { outcome, study } = view;
        const current = card ? fromView(view) : null;
        const next = card ? JSON.stringify([caseId, day, selectedId, card.cue, current]) : null;
        get("trial").hidden = !card;
        get("idle").hidden = Boolean(card);
        get("demo").textContent = caseId === "shift" ? "「勉強時間が変化」の作例に切り替える" : "「変化が続く」の作例に切り替える";
        get("facts").textContent = !card ? "" : card.cue === "text" ? "04の判定理由　文章の変化" : "04の判定理由　" + (card.cue === "both" ? "文章の変化・" : "") + "週の勉強時間が" + Math.abs(study.delta) + "分" + (study.delta < 0 ? "減少" : "増加");
        get("reason").textContent = outcome !== "candidate" ? "今回は声かけ候補がないため、生成はお休みです。01で作例を選ぶか、04で判定条件を確認できます。" : "この日の声かけは閉じています。別の日や作例で試せます。";
        if (next === key) return Boolean(current?.pause);
        key = next;
        if (pending) stop("");
        record = current;
        original = card ? scenes[card.cue] : "";
        get("reference").textContent = card?.text ?? "";
        reset();
        return Boolean(current?.pause);
      }
    };
  })();
})();
