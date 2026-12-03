"use strict";

const ChangeDecision = (() => {
  const AXES = Object.freeze(["喜び", "悲しみ", "期待", "驚き", "怒り", "恐れ", "嫌悪", "信頼"]);
  const DEFAULTS = Object.freeze({ emotion: 0.6, study: 90 });
  const EMOTION_RULE = Object.freeze({ recent: 7, earlier: 21, minRecent: 3, minEarlier: 4 });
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

  function emotionPeriods(day, chats, chatId) {
    const ordered = chats.toSorted((a, b) => a.at.localeCompare(b.at));
    const index = ordered.findIndex(chat => chat.id === chatId && chat.at.startsWith(day));
    const chat = ordered[index] ?? null;
    const start = offsetDay(day, 1 - EMOTION_RULE.recent - EMOTION_RULE.earlier);
    const recentStart = offsetDay(day, 1 - EMOTION_RULE.recent);
    const eligible = index >= 0 ? ordered.slice(0, index + 1) : ordered;
    const groups = new Map();
    for (const row of eligible) {
      const date = row.at.slice(0, 10);
      if (date < start || date > day) continue;
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(row);
    }
    const days = [];
    let unscored = 0;
    for (const [date, rows] of groups) {
      const scored = rows.filter(row => row.scores);
      unscored += rows.length - scored.length;
      if (!scored.length) continue;
      const scores = AXES.map((_, i) => round(median(scored.map(row => round(row.scores[i])))));
      days.push({ day: date, count: scored.length, scores, chats: scored });
    }
    return {
      chat, unscored,
      earlier: { start, end: offsetDay(recentStart, -1), days: days.filter(row => row.day < recentStart) },
      recent: { start: recentStart, end: day, days: days.filter(row => row.day >= recentStart) }
    };
  }

  function emotionSignal(day, chats, chatId, threshold) {
    const periods = emotionPeriods(day, chats, chatId);
    const { chat, recent, earlier } = periods;
    const minMatching = Math.max(3, Math.ceil(recent.days.length * 2 / 3));
    const dailyThreshold = round(threshold / 2);
    const ready = recent.days.length >= EMOTION_RULE.minRecent && earlier.days.length >= EMOTION_RULE.minEarlier;
    const axes = AXES.map((label, i) => {
      const selected = chat?.scores ? round(chat.scores[i]) : null;
      const baseline = earlier.days.length ? round(median(earlier.days.map(row => row.scores[i]))) : null;
      const latest = recent.days.length ? round(median(recent.days.map(row => row.scores[i]))) : null;
      if (!ready) return { label, selected, baseline, latest };
      const delta = round(latest - baseline);
      const matchingDays = recent.days.filter(row =>
        Math.sign(delta) * round(row.scores[i] - baseline) >= dailyThreshold).map(row => row.day);
      const hit = Math.abs(delta) >= threshold && matchingDays.length >= minMatching;
      return { label, selected, baseline, latest, delta, matchingDays, hit };
    });
    const hit = axes.filter(axis => axis.hit);
    const ranked = (hit.length ? hit : axes).map((axis, index) => ({
      axis, index, size: Math.abs(axis.delta ?? 0)
    })).toSorted((a, b) => b.size - a.size);
    return { ...periods, axes, state: ready ? "ready" : "history", threshold,
      focus: axes.indexOf(ranked[0].axis), hit, minMatching, dailyThreshold };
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
    const triggered = [
      ...(emotion.hit.length ? ["emotion"] : []),
      ...(study.state === "ready" && study.size >= study.threshold ? ["study"] : [])
    ];
    const outcome = triggered.length ? "candidate" : available.length ? "quiet" : "pending";
    return { day, emotion, study, outcome, triggered, available: available.map(([key]) => key) };
  }

  return { AXES, DEFAULTS, EMOTION_RULE, analyze, offsetDay };
})();

if (typeof module !== "undefined") module.exports = ChangeDecision;
