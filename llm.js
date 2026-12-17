"use strict";

window.ChangeLLM = (() => {
  const { prompts, scenes } = {"prompts":{"prompt":"高校生向けの学習記録アプリです。表示する声かけ本文だけを、自然な日本語の1〜2文、55文字以内で書いてください。答えなくてもよい軽い問いを一つまで使えます。気持ち・原因・事情を推測せず、評価や指示をしないでください。記録の監視や分析について触れず、絵文字と引用符は使わないでください。","shortPrompt":"高校生の学習アプリに載せる一言を書いて。質問を一つだけ、40文字以内。話し言葉で、問いかけは全角の？で終える。気持ちや原因の推測、説教、アドバイス、前置き、引用符は入れない。","examples":[{"role":"user","content":"場面：学習しやすい場所を振り返る。声かけの質問を一つだけ書いて。"},{"role":"assistant","content":"最近、勉強しやすい場所はあった？"},{"role":"user","content":"場面：少し前の英語の勉強を振り返る。声かけの質問を一つだけ書いて。"},{"role":"assistant","content":"この前の英語の勉強、どんな感じだった？"}]},"scenes":{"text":"記録に変化があり、最近の勉強を振り返る提案をする","less-study":"週の勉強時間が短くなった。今週の勉強を振り返る提案をする","more-study":"週の勉強時間が長くなった。今週の過ごし方を振り返る提案をする","both":"最近の記録と学習時間に変化。思い当たることがあれば振り返る提案をする"}};
  const script = document.currentScript.src;
  const workerURL = new URL("./llm-worker.js", script);
  workerURL.search = new URL(script).search;
  const get = id => document.getElementById("llm-" + id);
  const scene = get("scene");
  const status = get("status");
  let worker, checking = false, pending, key, original, ready = false;

  function messages(which) {
    const cue = scene.value.trim();
    return which === "a" ? [{ role: "system", content: prompts.shortPrompt }, ...prompts.examples,
      { role: "user", content: "場面：" + cue + "。声かけの質問を一つだけ書いて。" }] :
      [{ role: "system", content: prompts.prompt }, { role: "user", content: cue }];
  }

  function controls() {
    const busy = Boolean(pending);
    for (const which of ["a", "b"]) {
      get("run-" + which).disabled = busy || checking || !scene.value.trim();
      get("run-" + which).textContent = pending === which ? "生成を準備・実行中…" : "WebGPUで生成する " + which.toUpperCase();
    }
    get("state").textContent = busy ? (ready ? "生成中" : "準備・生成中") : ready ? "WebGPUで読み込み済み" : "WebGPU専用";
    get("stop").hidden = !worker;
    get("stop").textContent = busy ? "中止" : "モデルを解放";
    get("check").hidden = Boolean(worker);
    get("check").disabled = checking;
    scene.disabled = get("reset").disabled = busy;
  }

  function stop(message) {
    worker?.terminate();
    worker = pending = null;
    ready = false;
    status.textContent = message;
    controls();
  }

  function clearAnswers() {
    for (const which of ["a", "b"]) {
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
    if (pending || checking || !key || !scene.value.trim()) return;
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
        if (data.type === "progress") { status.textContent = data.text; return; }
        if (data.type === "error") { stop(data.text); return; }
        if (data.type !== "done") return;
        const text = data.text.trim();
        area.querySelector(".llm-output").textContent = text || "（本文の出力なし）";
        const length = [...text].length;
        area.querySelector(".llm-time").textContent = "WebGPU · " + (data.ms / 1000).toFixed(2) +
          "秒 · " + length + "文字" + (length > (which === "a" ? 40 : 55) ? "（指定より長い）" : "") +
          (data.limit ? " · 出力上限に到達" : "");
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
  scene.addEventListener("input", clearAnswers);
  get("reset").addEventListener("click", () => { scene.value = original; clearAnswers(); });
  get("check").addEventListener("click", async () => {
    checking = true;
    controls();
    status.textContent = "WebGPUを確認中…";
    try {
      const adapter = await navigator.gpu?.requestAdapter();
      status.textContent = adapter?.features.has("shader-f16")
        ? "必要なWebGPU機能を確認しました。まだモデルは取得していません。"
        : "必要なWebGPU機能（shader-f16）を確認できません。対応PCの新しいChromeやEdgeで試してください。";
    } catch {
      status.textContent = "このブラウザーでは対応を確認できませんでした。";
    } finally {
      checking = false;
      controls();
    }
  });

  return {
    show(card, caseId, day, selectedId, { outcome, study }) {
      const next = card ? JSON.stringify([caseId, day, selectedId, card.cue]) : null;
      get("trial").hidden = !card;
      get("idle").hidden = Boolean(card);
      get("demo").textContent = caseId === "shift" ? "「勉強時間が変化」の作例に切り替える" : "「変化が続く」の作例に切り替える";
      get("facts").textContent = !card ? "" : card.cue === "text" ? "04の判定理由　文章の変化" :
        "04の判定理由　" + (card.cue === "both" ? "文章の変化・" : "") + "週の勉強時間が" +
        Math.abs(study.delta) + "分" + (study.delta < 0 ? "減少" : "増加");
      get("reason").textContent = outcome !== "candidate" ?
        "今回は声かけ候補がないため、生成はお休みです。01で作例を選ぶか、04で判定条件を確認できます。" :
        "この日の声かけは閉じています。別の日や作例で試せます。";
      if (next === key) return;
      key = next;
      if (pending) stop("");
      original = card ? scenes[card.cue] : "";
      scene.value = original;
      get("reference").textContent = card?.text ?? "";
      clearAnswers();
    }
  };
})();
