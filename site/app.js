(() => {
  "use strict";

  const store = window.SiliconStore;
  const get = id => document.getElementById(id);
  const from = id => get(id).content.firstElementChild.cloneNode(true);
  const statusNames = { todo: "برای انجام", doing: "در حال انجام", done: "انجام‌شده" };
  const priorityNames = { normal: "عادی", high: "بالا", urgent: "فوری" };
  const number = new Intl.NumberFormat("fa");
  let state = store.empty();
  let selected = "";
  let editing = null;
  let dragged = null;
  let touchDrag = null;
  let suppressedTouchHandle = null;
  let pending = false;
  const board = get("board");
  const editor = get("editor");
  const confirmDialog = get("confirm");

  function notice(message, error = false) {
    const element = get("notice");
    element.textContent = message;
    element.hidden = !message;
    element.classList.toggle("error", error);
  }

  function button(label, action) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "button secondary small";
    element.textContent = label;
    element.addEventListener("click", action);
    return element;
  }

  function row(name, summary, actions) {
    const element = document.createElement("div");
    element.className = "admin-row";
    const details = document.createElement("div");
    const title = document.createElement("strong");
    title.dir = "auto";
    title.textContent = name;
    const hint = document.createElement("small");
    hint.className = "muted";
    hint.textContent = summary;
    details.append(title, hint);
    const controls = document.createElement("div");
    controls.className = "row-actions";
    controls.append(...actions);
    element.append(details, controls);
    return element;
  }

  function tab(name) {
    if (name !== "board") clearTouchDrag();
    for (const id of ["board", "manage"]) {
      get(id + "-tab").setAttribute("aria-pressed", String(id === name));
      get(id + "-view").hidden = id !== name;
    }
    get("workspace-path").querySelector("strong").textContent = name === "board" ? "برد پروژه‌ها" : "مدیریت";
  }

  function selectedProject() {
    return state.projects.find(project => project.id === selected && !project.archived);
  }

  function render() {
    const active = state.projects.filter(project => !project.archived);
    if (!selectedProject()) selected = active[0]?.id ?? "";
    get("projects").replaceChildren(...active.map(project => new Option(project.name, project.id)));
    get("projects").value = selected;
    renderBoard();
    renderManage();
  }

  function renderBoard() {
    clearTouchDrag();
    const project = selectedProject();
    get("board-title").textContent = project?.name ?? "برد پروژه‌ها";
    get("board-title").dir = "auto";
    const description = get("project-description");
    description.textContent = project?.description ?? "";
    description.hidden = !description.textContent;
    for (const id of ["new-card", "board-tools", "board"]) get(id).hidden = !project;
    get("empty-board").hidden = Boolean(project);
    if (!project) {
      delete board.dataset.project;
      board.replaceChildren();
      return;
    }

    const cards = state.cards.filter(card => card.projectId === project.id);
    const done = cards.filter(card => card.status === "done").length;
    get("progress").max = Math.max(cards.length, 1);
    get("progress").value = done;
    get("progress-label").textContent = number.format(done) + " از " + number.format(cards.length) + " انجام شد";
    const query = get("query").value.trim().toLocaleLowerCase("fa");
    const order = new Map(store.priorities.map((value, index) => [value, index]));
    const filtered = cards.filter(card => (card.title + " " + card.description).toLocaleLowerCase("fa").includes(query))
      .sort((left, right) => order.get(right.priority) - order.get(left.priority));
    const lanes = store.statuses.map(status => lane(status, filtered.filter(card => card.status === status), project.id));
    const scrollLeft = board.dataset.project === project.id ? board.scrollLeft : 0;
    board.dataset.project = project.id;
    board.replaceChildren(...lanes);
    board.scrollLeft = scrollLeft;
  }

  function lane(status, cards, projectId) {
    const element = from("lane-template");
    element.classList.add(status);
    element.dataset.status = status;
    element.setAttribute("aria-label", statusNames[status]);
    element.querySelector(".lane-name").textContent = statusNames[status];
    element.querySelector(".count").textContent = number.format(cards.length);
    element.querySelector(".add-card").addEventListener("click", () => openEditor("card", { projectId, status }));
    element.addEventListener("dragover", event => {
      if (!dragged || dragged.projectId !== projectId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      element.classList.add("drop-target");
    });
    element.addEventListener("dragleave", event => {
      if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget))
        element.classList.remove("drop-target");
    });
    element.addEventListener("drop", event => {
      if (!dragged || dragged.projectId !== projectId) return;
      event.preventDefault();
      element.classList.remove("drop-target");
      const source = dragged;
      dragged = null;
      moveCard(source, status);
    });
    const children = cards.map(cardNode);
    if (!children.length) {
      const empty = document.createElement("p");
      empty.className = "empty-lane";
      empty.textContent = "کارتی برای نمایش نیست.";
      children.push(empty);
    }
    element.querySelector(".lane-cards").replaceChildren(...children);
    return element;
  }

  function cardNode(card) {
    const element = from("card-template");
    const priority = element.querySelector(".priority");
    priority.classList.add(card.priority);
    priority.textContent = priorityNames[card.priority];
    const date = element.querySelector("time");
    date.hidden = !card.due;
    date.dateTime = card.due;
    date.textContent = card.due.replaceAll("-", "/");
    const title = element.querySelector(".card-title");
    title.textContent = card.title;
    title.addEventListener("click", () => openEditor("card", card));
    const handle = element.querySelector(".drag-handle");
    handle.setAttribute("aria-label", "جابه‌جایی کارت " + card.title);
    handle.addEventListener("click", event => {
      if (event.detail !== 0 && suppressedTouchHandle === handle) return;
      openEditor("card", card);
      get("editor-form").elements.status.focus();
    });
    handle.addEventListener("pointerdown", event => startTouchDrag(event, card, element));
    handle.addEventListener("pointermove", moveTouchDrag);
    handle.addEventListener("pointerup", endTouchDrag);
    function cancelPointer(event) {
      if (touchDrag?.pointerId === event.pointerId) clearTouchDrag();
    }
    handle.addEventListener("pointercancel", cancelPointer);
    handle.addEventListener("lostpointercapture", cancelPointer);
    handle.addEventListener("contextmenu", event => {
      if (touchDrag?.handle === handle) event.preventDefault();
    });
    const description = element.querySelector(".card-description");
    description.textContent = card.description;
    description.hidden = !card.description;
    const person = state.people.find(item => item.id === card.assignee);
    const assignee = element.querySelector(".assignee");
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.setAttribute("aria-hidden", "true");
    if (person) {
      avatar.textContent = Array.from(person.name.trim())[0];
    } else {
      avatar.classList.add("unassigned");
    }
    assignee.append(avatar, person?.name ?? "بدون مسئول");
    element.addEventListener("dragstart", event => {
      dragged = { ...card, revision: state.revision };
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", card.id);
    });
    element.addEventListener("dragend", () => {
      dragged = null;
      document.querySelectorAll(".drop-target").forEach(lane => lane.classList.remove("drop-target"));
    });
    return element;
  }

  function moveCard(source, status) {
    if (source.status === status) return;
    void commit(current => {
      const card = current.cards.find(item => item.id === source.id);
      const project = current.projects.find(item => item.id === source.projectId);
      if (!card || card.projectId !== source.projectId || !project || project.archived) return unavailable();
      card.status = status;
    }, "کارت جابه‌جا شد.", source.revision);
  }

  function startTouchDrag(event, card, element) {
    suppressedTouchHandle = null;
    if (!["touch", "pen"].includes(event.pointerType) || !event.isPrimary || touchDrag || pending) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    element.draggable = false;
    touchDrag = {
      pointerId: event.pointerId, handle, element,
      source: { ...card, revision: state.revision },
      startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY,
      target: null, preview: null, frame: 0, lastFrame: 0
    };
  }

  function moveTouchDrag(event) {
    const drag = touchDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.preview) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 7) return;
      drag.preview = document.createElement("div");
      drag.preview.className = "drag-preview";
      drag.preview.setAttribute("aria-hidden", "true");
      drag.preview.dir = "auto";
      drag.preview.textContent = drag.source.title;
      document.body.append(drag.preview);
      board.classList.add("touch-dragging");
      drag.element.classList.add("touch-drag-source");
      drag.frame = requestAnimationFrame(scrollDuringDrag);
    }
    const halfWidth = drag.preview.offsetWidth / 2;
    const x = Math.max(halfWidth, Math.min(innerWidth - halfWidth, drag.x));
    const y = Math.max(drag.preview.offsetHeight + 10, drag.y);
    drag.preview.style.transform = `translate(${x}px, ${y}px) translate(-50%, calc(-100% - 10px))`;
    updateTouchTarget(drag);
  }

  function updateTouchTarget(drag) {
    const bounds = board.getBoundingClientRect();
    let target = null;
    if (drag.x >= bounds.left && drag.x < bounds.right && drag.y >= bounds.top && drag.y < bounds.bottom) {
      target = Array.from(board.children).find(lane => {
        const { left, right } = lane.getBoundingClientRect();
        return drag.x >= left && drag.x < right;
      }) ?? null;
    }
    if (drag.target === target) return;
    drag.target?.classList.remove("drop-target");
    drag.target = target;
    if (target?.dataset.status !== drag.source.status) target?.classList.add("drop-target");
  }

  function scrollDuringDrag(time) {
    const drag = touchDrag;
    const { top, bottom, left, right } = board.getBoundingClientRect();
    const edge = 48;
    if (drag.y >= top && drag.y < bottom && drag.x >= left && drag.x < right) {
      const speed = Math.max(0, edge - (right - drag.x)) - Math.max(0, edge - (drag.x - left));
      const elapsed = drag.lastFrame ? Math.min(time - drag.lastFrame, 32) : 16;
      const before = board.scrollLeft;
      board.scrollLeft += speed * elapsed / 90;
      if (board.scrollLeft !== before) updateTouchTarget(drag);
    }
    drag.lastFrame = time;
    drag.frame = requestAnimationFrame(scrollDuringDrag);
  }

  function endTouchDrag(event) {
    const drag = touchDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.preview) {
      moveTouchDrag(event);
      suppressedTouchHandle = drag.handle;
      const status = drag.target?.dataset.status;
      if (status) moveCard(drag.source, status);
    }
    clearTouchDrag();
  }

  function clearTouchDrag() {
    if (!touchDrag) return;
    const drag = touchDrag;
    touchDrag = null;
    cancelAnimationFrame(drag.frame);
    drag.preview?.remove();
    drag.target?.classList.remove("drop-target");
    drag.element.classList.remove("touch-drag-source");
    drag.element.draggable = true;
    board.classList.remove("touch-dragging");
    if (drag.handle.hasPointerCapture(drag.pointerId))
      drag.handle.releasePointerCapture(drag.pointerId);
  }

  function renderManage() {
    const projects = state.projects.map(project => row(project.name, project.archived ? "بایگانی‌شده" : "فعال", [
      button("ویرایش", () => openEditor("project", project)),
      button(project.archived ? "بازگردانی" : "بایگانی", () => {
        void commit(current => {
          const item = current.projects.find(value => value.id === project.id);
          if (!item) return unavailable();
          item.archived = !project.archived;
        }, "وضعیت پروژه ذخیره شد.", state.revision);
      })
    ]));
    const people = state.people.map(person => row(person.name, person.active ? "فعال" : "غیرفعال", [
      button("ویرایش", () => openEditor("person", person)),
      button(person.active ? "غیرفعال‌کردن" : "فعال‌کردن", () => {
        void commit(current => {
          const item = current.people.find(value => value.id === person.id);
          if (!item) return unavailable();
          item.active = !person.active;
          if (!item.active) current.cards.forEach(card => { if (card.assignee === item.id) card.assignee = ""; });
        }, "وضعیت عضو ذخیره شد.", state.revision);
      })
    ]));
    renderRows("project-list", projects, "هنوز پروژه‌ای ندارید.");
    renderRows("person-list", people, "هنوز عضوی اضافه نشده.");
  }

  function renderRows(id, rows, empty) {
    if (!rows.length) {
      const message = document.createElement("p");
      message.className = "muted";
      message.textContent = empty;
      rows.push(message);
    }
    get(id).replaceChildren(...rows);
  }

  function field(label, name, value, options = {}) {
    const wrapper = document.createElement("label");
    wrapper.textContent = label;
    const input = document.createElement(options.choices ? "select" : options.rows ? "textarea" : "input");
    input.name = name;
    if (options.choices) input.replaceChildren(...options.choices.map(([id, label]) => new Option(label, id)));
    if (options.type) input.type = options.type;
    if (options.rows) input.rows = options.rows;
    if (options.max) input.maxLength = options.max;
    input.required = Boolean(options.required);
    input.value = value ?? "";
    wrapper.append(input);
    return wrapper;
  }

  function openEditor(type, item = {}) {
    editing = { type, item, revision: state.revision };
    const types = { card: "کارت", project: "پروژه", person: "عضو" };
    get("editor-title").textContent = item.id ? "ویرایش " + types[type] : types[type] + " جدید";
    get("editor-error").hidden = true;
    get("delete-card").hidden = type !== "card" || !item.id;
    let fields;
    if (type === "card") {
      const assignees = [["", "بدون مسئول"], ...state.people.filter(person => person.active).map(person => [person.id, person.name])];
      fields = [
        field("عنوان", "title", item.title, { required: true, max: 120 }),
        field("توضیحات", "description", item.description, { rows: 3, max: 1200 }),
        field("ستون", "status", item.status ?? "todo", { choices: Object.entries(statusNames) }),
        field("اولویت", "priority", item.priority ?? "normal", { choices: Object.entries(priorityNames) }),
        field("مسئول", "assignee", item.assignee, { choices: assignees }),
        field("موعد (میلادی)", "due", item.due, { type: "date" })
      ];
    } else {
      fields = [field("نام", "name", item.name, { required: true, max: 80 })];
      if (type === "project") fields.push(field("توضیح", "description", item.description, { rows: 3, max: 240 }));
    }
    get("editor-fields").replaceChildren(...fields);
    editor.showModal();
    get("editor-fields").querySelector("input").focus();
  }

  function unavailable() {
    throw new Error("این مورد در دسترس نیست یا تغییر کرده.");
  }

  function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, "0")).join("");
  }

  function upsert(list, item) {
    if (!item.id) return list.push({ ...item, id: newId() });
    const position = list.findIndex(value => value.id === item.id);
    if (position === -1) return unavailable();
    list[position] = item;
  }

  function applyEditor(current, edit, form) {
    const value = name => String(form.get(name) ?? "").trim();
    const item = edit.item;
    if (edit.type === "card") {
      const project = current.projects.find(project => project.id === item.projectId);
      if (!project || project.archived) return unavailable();
      const assignee = value("assignee");
      if (assignee && !current.people.some(person => person.id === assignee && person.active)) return unavailable();
      upsert(current.cards, {
        id: item.id, projectId: project.id, title: value("title"), description: value("description"),
        status: value("status"), priority: value("priority"), assignee, due: value("due")
      });
    } else if (edit.type === "project") {
      upsert(current.projects, { id: item.id, name: value("name"), description: value("description"), archived: item.archived ?? false });
    } else {
      upsert(current.people, { id: item.id, name: value("name"), active: item.active ?? true });
    }
  }

  async function commit(change, message, revision, recover = false) {
    if (pending) return false;
    pending = true;
    try {
      state = await store.write(change, revision, recover);
      render();
      notice(message);
      return true;
    } catch (error) {
      if (error instanceof store.RevisionConflict) {
        state = store.read();
        render();
      }
      if (editor.open) {
        const alert = get("editor-error");
        alert.textContent = error.message;
        alert.hidden = false;
      } else {
        notice(error.message, true);
      }
      return false;
    } finally {
      pending = false;
    }
  }

  function confirm(title, message, action) {
    get("confirm-title").textContent = title;
    get("confirm-message").textContent = message;
    confirmDialog.returnValue = "";
    confirmDialog.addEventListener("close", () => {
      if (confirmDialog.returnValue === "confirm") void action();
    }, { once: true });
    confirmDialog.showModal();
  }

  get("editor-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!editing) return;
    const edit = editing;
    const form = new FormData(event.currentTarget);
    if (await commit(current => applyEditor(current, edit, form), "ذخیره شد.", edit.revision)) editor.close();
  });
  get("delete-card").addEventListener("click", () => {
    const edit = editing;
    confirm("حذف کارت", "این کارت از برد حذف می‌شه.", async () => {
      if (await commit(current => {
        if (!current.cards.some(card => card.id === edit.item.id)) return unavailable();
        current.cards = current.cards.filter(card => card.id !== edit.item.id);
      }, "کارت حذف شد.", edit.revision)) editor.close();
    });
  });
  get("close-editor").addEventListener("click", () => editor.close());
  get("cancel-editor").addEventListener("click", () => editor.close());
  get("board-tab").addEventListener("click", () => tab("board"));
  get("manage-tab").addEventListener("click", () => tab("manage"));
  get("create-first").addEventListener("click", () => openEditor("project"));
  get("new-project").addEventListener("click", () => openEditor("project"));
  get("new-person").addEventListener("click", () => openEditor("person"));
  get("new-card").addEventListener("click", () => openEditor("card", { projectId: selected, status: "todo" }));
  get("projects").addEventListener("change", event => {
    selected = event.target.value;
    get("query").value = "";
    renderBoard();
  });
  get("query").addEventListener("input", renderBoard);

  get("export").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2) + "\n"], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "siliconflow-" + new Date().toISOString().slice(0, 10) + ".json";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  get("import").addEventListener("click", () => get("import-file").click());
  get("import-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("حجم فایل باید حداکثر ۱۰ مگابایت باشه.");
      const imported = store.parse(await file.text());
      confirm("جایگزینی برد", "پروژه‌ها و کارت‌های فعلی این مرورگر با محتوای فایل جایگزین می‌شن.", () =>
        commit(() => imported, "فایل برد وارد شد.", undefined, true));
    } catch (error) {
      notice(error.message, true);
    }
  });

  window.addEventListener("storage", event => {
    if (event.key !== store.key) return;
    try {
      state = store.read();
      render();
      notice("برد از برگهٔ دیگه به‌روزرسانی شد.");
    } catch (error) {
      notice(error.message, true);
    }
  });
  try {
    state = store.read();
  } catch (error) {
    notice(error.message, true);
  }
  render();
})();
