"use strict";

const ChangeScenarios = (() => {
  const day = date => `2026-11-${String(date).padStart(2, "0")}`;
  const lastDay = day(22);
  const chat = (id, date, time, text) => ({ id, at: `${day(date)}T${time}`, text });
  const earlyChats = [
    chat("mon", 16, "18:20", "今日は英語の単語と文法を復習しました。"),
    chat("wed", 18, "20:10", "学校で配られた問題集の12ページをやった。"),
    chat("fri", 20, "21:00", "数学のプリントを提出して、英語の宿題を進めた。"),
    chat("sat", 21, "19:30", "今日は英語をやった。明日は数学の復習をする予定。"),
    chat("morning", 22, "09:15", "数学の問題を二つ解いた。午後は残りを進める。")
  ];
  const normal = chat("evening", 22, "20:00", "今日の数学の復習はここまで。次は問題集の13ページからやる。");
  const changed = chat("evening", 22, "20:00", "うわ、やった！ずっと解けなかった問題が解けて、すごくうれしい！！");
  const weekBefore = [60, 65, 45, 55, 70, 65, 60];
  const normalWeek = [60, 50, 55, 45, 70, 60, 65];
  const shorterWeek = [60, 45, 35, 40, 30, 25, 20];
  const studyDays = minutes => minutes.map((value, i) => ({ day: day(i + 9), minutes: value }));
  const SCENARIOS = {
    shift: {
      button: "両方が変化", detail: "勉強時間が減った週に、最後のチャットでうれしい出来事を報告する作例。",
      lastDay, chats: [...earlyChats, changed], studyDays: studyDays([...weekBefore, ...shorterWeek])
    },
    steady: {
      button: "普段どおり", detail: "勉強時間もチャットも普段に近い作例。",
      lastDay, chats: [...earlyChats, normal], studyDays: studyDays([...weekBefore, ...normalWeek])
    },
    study: {
      button: "勉強時間が変化", detail: "チャットは「普段どおり」と同じで、勉強時間だけが減った作例。",
      lastDay, chats: [...earlyChats, normal], studyDays: studyDays([...weekBefore, ...shorterWeek])
    },
    short: {
      button: "記録が少ない", detail: "勉強は4日分、チャットは1件。比較に必要な記録を確認できる作例。",
      lastDay, chats: [normal], studyDays: studyDays([...weekBefore, ...normalWeek]).slice(-4)
    }
  };
  return { SCENARIOS };
})();

if (typeof module !== "undefined") module.exports = ChangeScenarios;
