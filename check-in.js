"use strict";

const ChangeCheckIn = (() => {
  const messages = {
    text: "最近の勉強、少し振り返ってみる？",
    "less-study": "今週の勉強、少し振り返ってみる？ また今度でも大丈夫だよ。",
    "more-study": "今週、勉強しやすかった時間はあった？",
    both: "最近の勉強や過ごし方、少し振り返ってみる？"
  };

  function cueFor({ outcome, triggered, study }) {
    if (outcome !== "candidate") return null;
    if (!triggered.includes("study")) return "text";
    if (triggered.includes("emotion")) return "both";
    return study.delta < 0 ? "less-study" : "more-study";
  }

  function makeCheckIn() {
    const cards = new Map();
    return {
      show(caseId, day, cue) {
        if (!cue) return null;
        const key = `${caseId}/${day}`;
        let card = cards.get(key);
        if (!card) {
          card = { cue, text: messages[cue], dismissed: false };
          cards.set(key, card);
        }
        if (card.dismissed) return null;
        if (card.cue !== cue) {
          card.cue = cue;
          card.text = messages[cue];
        }
        return card;
      },
      dismiss(card) { card.dismissed = true; }
    };
  }

  return { cueFor, makeCheckIn };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ChangeCheckIn;
