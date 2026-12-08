(() => {
  "use strict";

  const key = "siliconflow-portable-board-v1";
  const statuses = ["todo", "doing", "done"];
  const priorities = ["normal", "high", "urgent"];
  const empty = () => ({ format: "siliconflow-portable", version: 1, revision: 0, projects: [], people: [], cards: [] });
  const invalid = () => { throw new Error("ساختار فایل با سیلیکون فلو پورتابل سازگار نیست."); };
  class RevisionConflict extends Error {}

  function text(value, maxlength, required = false) {
    if (typeof value !== "string" || value.length > maxlength || (required && !value.trim())) invalid();
    return value;
  }

  function id(value) {
    if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) invalid();
    return value;
  }

  function flag(value) {
    if (typeof value !== "boolean") invalid();
    return value;
  }

  function list(value, limit, project) {
    if (!Array.isArray(value) || value.length > limit) invalid();
    const seen = new Set();
    return value.map(item => {
      if (!item || typeof item !== "object") invalid();
      const entry = project(item);
      if (seen.has(entry.id)) invalid();
      seen.add(entry.id);
      return entry;
    });
  }

  function date(value) {
    if (value === "") return value;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid();
    const parsed = new Date(value + "T00:00:00Z");
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid();
    return value;
  }

  function parse(raw) {
    let source;
    try { source = JSON.parse(raw); } catch { invalid(); }
    if (source?.format !== "siliconflow-portable" || source.version !== 1 ||
        !Number.isSafeInteger(source.revision) || source.revision < 0 || source.revision >= Number.MAX_SAFE_INTEGER) invalid();

    const projects = list(source.projects, 100, item => ({
      id: id(item.id), name: text(item.name, 80, true),
      description: text(item.description, 240), archived: flag(item.archived)
    }));
    const people = list(source.people, 200, item => ({
      id: id(item.id), name: text(item.name, 80, true), active: flag(item.active)
    }));
    const projectIds = new Set(projects.map(item => item.id));
    const personIds = new Set(people.map(item => item.id));
    const cards = list(source.cards, 3000, item => {
      if (!projectIds.has(item.projectId) || !statuses.includes(item.status) || !priorities.includes(item.priority) ||
          (item.assignee !== "" && !personIds.has(item.assignee))) invalid();
      return {
        id: id(item.id), projectId: item.projectId, title: text(item.title, 120, true),
        description: text(item.description, 1200), status: item.status,
        priority: item.priority, assignee: item.assignee, due: date(item.due)
      };
    });
    return { ...empty(), revision: source.revision, projects, people, cards };
  }

  function read() {
    const raw = localStorage.getItem(key);
    return raw === null ? empty() : parse(raw);
  }

  function write(change, expect, recover = false) {
    function save() {
      let current;
      try { current = read(); } catch (error) {
        if (!recover) throw error;
        current = empty();
      }
      if (expect !== undefined && current.revision !== expect)
        throw new RevisionConflict("برد در برگهٔ دیگه عوض شده. پنجره رو ببندید و دوباره ویرایش کنید.");
      const next = change(current) ?? current;
      next.revision = current.revision + 1;
      const clean = parse(JSON.stringify(next));
      localStorage.setItem(key, JSON.stringify(clean));
      return clean;
    }
    return navigator.locks ? navigator.locks.request(key, save) : Promise.resolve().then(save);
  }

  window.SiliconStore = Object.freeze({ key, statuses, priorities, empty, read, write, parse, RevisionConflict });
})();
