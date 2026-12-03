"use strict";

const PersonalRecords = (() => {
  const KEY = "tanq-kakekoe-lab:personal:v1";

  function validate(snapshot, analyze) {
    const { data, day, selectedId } = snapshot ?? {};
    if (!data || !Array.isArray(data.chats) || !Array.isArray(data.studyDays) ||
        typeof day !== "string" || (selectedId !== null && typeof selectedId !== "string")) {
      throw new Error("保存した記録の形式を読み取れません。");
    }
    const ids = new Set();
    for (const chat of data.chats) {
      if (!chat || typeof chat.id !== "string" || ids.has(chat.id)) {
        throw new Error("保存したチャットの識別子を読み取れません。");
      }
      ids.add(chat.id);
    }
    analyze(data, day, selectedId);
    return snapshot;
  }

  function open(accessStorage, analyze) {
    let known;
    function check(storage) {
      if (storage.getItem(KEY) !== known) {
        throw new Error("別のタブで保存内容が変わりました。新しいタブで最新版を確認できます。");
      }
    }
    return {
      get hasSaved() { return typeof known === "string"; },
      read() {
        const storage = accessStorage();
        known = storage.getItem(KEY);
        if (known === null) return null;
        const saved = JSON.parse(known);
        if (saved?.version !== 1) throw new Error("保存した記録の形式を読み取れません。");
        return validate(saved.snapshot, analyze);
      },
      save(snapshot) {
        validate(snapshot, analyze);
        const storage = accessStorage();
        check(storage);
        const raw = JSON.stringify({ version: 1, snapshot });
        storage.setItem(KEY, raw);
        known = raw;
      },
      clear() {
        const storage = accessStorage();
        check(storage);
        storage.removeItem(KEY);
        known = null;
      }
    };
  }
  return { open };
})();

if (typeof module !== "undefined") module.exports = PersonalRecords;
