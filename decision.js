"use strict";

const ChangeDecision = (() => {
  const AXES = Object.freeze(["喜び", "悲しみ", "期待", "驚き", "怒り", "恐れ", "嫌悪", "信頼"]);
  const DEFAULTS = Object.freeze({ emotion: 0.8, study: 90 });
  const DAY = 86_400_000;
  const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  const round = value => Math.round((value + Number.EPSILON) * 100) / 100;

  function dayNumber(day) {
    const date = new Date(day + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(+date) ||
        date.toISOString().slice(0, 10) !== day) {
      throw new Error("記録の日付を確認してください。");
    }
    return +date / DAY;
  }

  function offsetDay(day, offset) {
    return new Date((dayNumber(day) + offset) * DAY).toISOString().slice(0, 10);
  }

  function validateChat(chat) {
    if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(chat.at)) {
      throw new Error("チャットの記録日時を確認してください。");
    }
    dayNumber(chat.at.slice(0, 10));
    if (typeof chat.text !== "string" || !chat.text.trim() || chat.text.length > 500) {
      throw new Error("チャットを500文字以内で入力してください。");
    }
    if (chat.scores != null && (!Array.isArray(chat.scores) || chat.scores.length !== AXES.length ||
        !AXES.every((_, index) => inRange(chat.scores[index], 0, 3)))) {
      throw new Error("DeBERTaのスコアは0〜3の値が8つ必要です。");
    }
  }

  function median(values) {
    const sorted = values.toSorted((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function week(end, studyDays) {
    const rows = Array.from({ length: 7 }, (_, index) => {
      const day = offsetDay(end, index - 6);
      return { day, minutes: studyDays.get(day) ?? null };
    });
    const recorded = rows.filter(row => row.minutes !== null);
    return {
      start: rows[0].day, end, rows, count: recorded.length,
      total: recorded.length === 7 ? recorded.reduce((sum, row) => sum + row.minutes, 0) : null
    };
  }

  function studySignal(day, minutesByDay, threshold) {
    const recent = week(day, minutesByDay);
    const previous = week(offsetDay(day, -7), minutesByDay);
    const delta = recent.total != null && previous.total != null ? recent.total - previous.total : null;
    return {
      state: delta === null ? "history" : "ready", recent, previous, delta,
      size: delta === null ? null : Math.abs(delta), threshold
    };
  }

  function emotionSignal(day, chats, chatId, threshold) {
    const ordered = chats.toSorted((a, b) => a.at.localeCompare(b.at));
    const index = ordered.findIndex(chat => chat.id === chatId && chat.at.startsWith(day));
    const chat = ordered[index] ?? null;
    const prior = chat ? ordered.slice(0, index)
      .filter(item => item.scores && item.at.slice(0, 10) >= offsetDay(day, -7)).slice(-3) : [];
    const scores = chat?.scores?.map(round);
    if (!scores || prior.length < 2) {
      const axes = AXES.map((label, i) => ({ label, latest: scores?.[i] ?? null }));
      const state = !chat ? "empty" : scores ? "history" : "unscored";
      return { state, chat, prior, axes, threshold };
    }
    const axes = AXES.map((label, i) => {
      const baseline = round(median(prior.map(item => round(item.scores[i]))));
      return { label, latest: scores[i], baseline, delta: round(scores[i] - baseline) };
    });
    const size = Math.max(...axes.map(axis => Math.abs(axis.delta)));
    const leading = axes.filter(axis => Math.abs(axis.delta) === size);
    return { state: "ready", chat, prior, axes, leading, size, threshold };
  }

  function analyze(data, day, selectedId, thresholds = DEFAULTS) {
    if (!inRange(thresholds.emotion, 0.1, 3) || !inRange(thresholds.study, 1, 10080)) {
      throw new Error("判定の基準を確認してください。");
    }
    data.chats.forEach(validateChat);
    const minutesByDay = new Map();
    for (const entry of data.studyDays) {
      dayNumber(entry.day);
      if (minutesByDay.has(entry.day)) throw new Error("勉強時間は1日1件です。");
      if (!Number.isInteger(entry.minutes) || !inRange(entry.minutes, 0, 1440)) {
        throw new Error("勉強時間は0〜1440分の整数で入力してください。");
      }
      minutesByDay.set(entry.day, entry.minutes);
    }
    const emotion = emotionSignal(day, data.chats, selectedId, thresholds.emotion);
    const study = studySignal(day, minutesByDay, thresholds.study);
    const available = Object.entries({ emotion, study }).filter(([, signal]) => signal.state === "ready");
    const triggered = available.filter(([, signal]) => signal.size >= signal.threshold).map(([key]) => key);
    const outcome = triggered.length ? "candidate" : available.length ? "quiet" : "pending";
    return { day, emotion, study, outcome, triggered, available: available.map(([key]) => key) };
  }

  return { AXES, DEFAULTS, analyze, offsetDay };
})();

if (typeof module !== "undefined") module.exports = ChangeDecision;
