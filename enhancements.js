(() => {
  "strict";

  const keyDb = "COLONY_DATA_V6";
  const keyConfig = "COLONY_CONFIG_V6";
  const keyJamaats = "COLONY_JAMAATS_V6";

  function normalizeText(value) {
    return String(value ?? "")
      .trim()
      .replace(/\s+/g, " ");
  }

  function migrateDatabase() {
    if (!Array.isArray(window.db)) return;
    const migrated = window.db.map((record) => {
      const copy = { ...record };
      copy.id =
        normalizeText(copy.id || "") || (window.generateId ? window.generateId("M") : "M-" + crypto.randomUUID());
      copy.name = normalizeText(copy.name);
      copy.type = copy.type || "Mard";
      copy.bldg = normalizeText(copy.bldg);
      copy.wing = normalizeText(copy.wing);
      copy.floor = normalizeText(copy.floor);
      copy.flat = normalizeText(copy.flat);
      copy.waqt = copy.waqt || "None";
      copy.count = Math.max(1, parseInt(copy.count, 10) || 1);
      copy.createdAt =
        copy.createdAt || copy.timestamp || new Date().toISOString();
      copy.updatedAt = copy.updatedAt || copy.timestamp || copy.createdAt;
      if (copy.type === "Masturaat") {
        copy.mahramId = copy.mahramId || copy.linkId || "";
        copy.primaryHeadId = copy.primaryHeadId || copy.linkId || copy.mahramId || "";
        copy.mahramRelation = copy.mahramRelation || "Wife";
        if (!Array.isArray(copy.mahrams)) {
          copy.mahrams = copy.mahramId
            ? [{ mardId: copy.mahramId, relation: copy.mahramRelation }]
            : [];
        }
      }
      return copy;
    });
    window.db.splice(0, window.db.length, ...migrated);

    if (typeof window.reconcileHouseHeads === "function") {
      window.reconcileHouseHeads(window.db);
    }

    const seen = new Set();
    const normalized = window.db.filter((record) => {
      const id = record.id.toLowerCase();
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });

    // Merge duplicate Masturaat records sharing same flat + overlapping Mahram/relation links
    const waqtRank = { None: 0, Sheroza: 1, Ashra: 2, Chilla: 3, "2 Maah": 4, "4 Maah": 4, "5 Maah": 5 };
    const idRemap = new Map();
    const canonicalMasturaat = [];
    const nonMasturaat = [];

    normalized.forEach((record) => {
      if (record.type !== "Masturaat") {
        nonMasturaat.push(record);
        return;
      }
      const flatKey = [
        normalizeText(record.bldg).toLowerCase(),
        normalizeText(record.wing).toLowerCase(),
        normalizeText(record.floor).toLowerCase(),
        normalizeText(record.flat).toLowerCase(),
      ].join("|");
      const recMahrams = Array.isArray(record.mahrams) ? record.mahrams : [];
      const recPrimary = record.mahramId || record.linkId || "";
      const recRel = normalizeText(record.mahramRelation).toLowerCase();

      const match = canonicalMasturaat.find((existing) => {
        const exFlatKey = [
          normalizeText(existing.bldg).toLowerCase(),
          normalizeText(existing.wing).toLowerCase(),
          normalizeText(existing.floor).toLowerCase(),
          normalizeText(existing.flat).toLowerCase(),
        ].join("|");
        if (flatKey !== exFlatKey) return false;
        const exPrimary = existing.mahramId || existing.linkId || "";
        const exRel = normalizeText(existing.mahramRelation).toLowerCase();
        if (recPrimary && exPrimary && recPrimary === exPrimary && recRel === exRel) return true;
        if (normalizeText(existing.name).toLowerCase() === normalizeText(record.name).toLowerCase()) return true;
        return recMahrams.some((rm) =>
          (existing.mahrams || []).some((em) => em.mardId === rm.mardId && normalizeText(em.relation).toLowerCase() === normalizeText(rm.relation).toLowerCase())
        );
      });

      if (!match) {
        canonicalMasturaat.push(record);
        return;
      }

      idRemap.set(record.id, match.id);
      const mergedMahrams = [...(match.mahrams || [])];
      recMahrams.forEach((rm) => {
        if (rm?.mardId && !mergedMahrams.some((em) => em.mardId === rm.mardId)) {
          mergedMahrams.push({ mardId: rm.mardId, relation: rm.relation || "Wife" });
        }
      });
      if (recPrimary && !mergedMahrams.some((em) => em.mardId === recPrimary)) {
        mergedMahrams.push({ mardId: recPrimary, relation: record.mahramRelation || "Wife" });
      }
      match.mahrams = mergedMahrams;

      const mc = match.masturaatCounts || {};
      const rc = record.masturaatCounts || {};
      match.masturaatCounts = {
        sheroza: Math.max(parseInt(mc.sheroza, 10) || 0, parseInt(rc.sheroza, 10) || 0),
        ashra: Math.max(parseInt(mc.ashra, 10) || 0, parseInt(rc.ashra, 10) || 0),
        chilla: Math.max(parseInt(mc.chilla, 10) || 0, parseInt(rc.chilla, 10) || 0),
        twoMaah: Math.max(parseInt(mc.twoMaah, 10) || 0, parseInt(rc.twoMaah, 10) || 0),
      };
      if ((waqtRank[record.waqt] || 0) > (waqtRank[match.waqt] || 0)) {
        match.waqt = record.waqt;
        match.count = Math.max(parseInt(match.count, 10) || 1, parseInt(record.count, 10) || 1);
      }
    });

    if (idRemap.size > 0 && Array.isArray(window.jamaats)) {
      window.jamaats.forEach((j) => {
        if (!Array.isArray(j.members)) return;
        const seenM = new Set();
        j.members = j.members
          .map((m) => {
            const targetId = idRemap.get(m.masturaatId || m.id) || (m.masturaatId || m.id);
            return { ...m, id: targetId, masturaatId: targetId };
          })
          .filter((m) => {
            if (seenM.has(m.id)) return false;
            seenM.add(m.id);
            return true;
          });
      });
      window.safeSetItem ? window.safeSetItem(keyJamaats, window.jamaats) : localStorage.setItem(keyJamaats, JSON.stringify(window.jamaats));
    }

    window.db.splice(0, window.db.length, ...nonMasturaat, ...canonicalMasturaat);
    window.safeSetItem ? window.safeSetItem(keyDb, window.db) : localStorage.setItem(keyDb, JSON.stringify(window.db));

    if (Array.isArray(window.followups)) {
      const mapReason = (raw) => {
        const s = String(raw || "").trim();
        if (s === "Emergency" || s === "New" || s === "Judna" || s === "5 Aamaal" || s.startsWith("Jamaat")) return s;
        if (s === "Aamaal" || s === "Taleem / Amal") return "5 Aamaal";
        return "Judna";
      };
      const completedJamaatIds = new Set(
        (window.jamaats || []).filter((j) => j.completed === true).map((j) => j.id),
      );
      const migratedFu = window.followups.map((item) => {
        let progress = item.progress;
        if (!["P", "I", "D"].includes(progress)) {
          const st = String(item.status || "");
          progress = st === "Done" ? "D" : st === "In Progress" ? "I" : "P";
        }
        let reason = item.reason || item.status;
        reason = ["Pending", "In Progress", "Done", ""].includes(String(reason || "")) ? "Judna" : mapReason(reason);
        let note = item.note || "";
        if (note.startsWith("Attended ") && (!item.jamaatId || !completedJamaatIds.has(item.jamaatId))) {
          note = note.replace(/^Attended /, "Assigned to ") + " — Pending completion";
        }
        return { ...item, reason, progress, note };
      });
      // Deduplicate: keep at most 1 follow-up per person (most recent / Emergency priority)
      const byPerson = new Map();
      migratedFu.forEach((item) => {
        const key = (item.memberId && String(item.memberId).trim().toLowerCase()) ||
          `name:${normalizeText(item.member).toLowerCase()}`;
        if (!key || key === "name:") return;
        if (!byPerson.has(key)) {
          byPerson.set(key, item);
        } else {
          const prev = byPerson.get(key);
          const prevTime = Date.parse(prev.updatedAt || prev.createdAt || 0) || 0;
          const curTime = Date.parse(item.updatedAt || item.createdAt || 0) || 0;
          if (item.reason === "Emergency" && prev.reason !== "Emergency") {
            byPerson.set(key, item);
          } else if (curTime > prevTime && prev.reason !== "Emergency") {
            byPerson.set(key, item);
          }
        }
      });
      window.followups.splice(0, window.followups.length, ...byPerson.values());
      window.safeSetItem ? window.safeSetItem("COLONY_FOLLOWUPS_V1", window.followups) : localStorage.setItem("COLONY_FOLLOWUPS_V1", JSON.stringify(window.followups));
    }
  }

  function normalizeJamaats() {
    if (!Array.isArray(window.jamaats)) return;
    const normalizedJamaats = window.jamaats.map((jamaat) => ({
      ...jamaat,
      members: Array.isArray(jamaat.members) ? jamaat.members : [],
      completed: Boolean(jamaat.completed),
      createdAt:
        jamaat.createdAt || jamaat.createdTimestamp || new Date().toISOString(),
      completedAt:
        jamaat.completedAt ||
        (jamaat.completed ? new Date().toISOString() : null),
    }));
    window.jamaats.splice(0, window.jamaats.length, ...normalizedJamaats);
    window.safeSetItem ? window.safeSetItem(keyJamaats, window.jamaats) : localStorage.setItem(keyJamaats, JSON.stringify(window.jamaats));
  }

  function duplicateWarning() {
    const nameInput = document.getElementById("name");
    if (!nameInput) return;
    let warning = document.getElementById("duplicateWarning");
    if (!warning) {
      warning = document.createElement("div");
      warning.id = "duplicateWarning";
      warning.className = "duplicate-warning";
      warning.setAttribute("role", "status");
      nameInput.closest(".input-group")?.appendChild(warning);
    }

    nameInput.addEventListener("input", () => {
      const editId = document.getElementById("editId")?.value;
      const nameBeforeSave = normalizeText(document.getElementById("name")?.value);
      const name = normalizeText(nameInput.value).toLowerCase();
      if (name.length < 3) {
        warning.textContent = "";
        return;
      }
      const matches = window.db.filter(
        (record) =>
          record.id !== editId &&
          normalizeText(record.name).toLowerCase() === name,
      );
      warning.textContent = matches.length
        ? `Possible duplicate: ${matches.length} existing member${matches.length > 1 ? "s" : ""} has this name.`
        : "";
    });
  }
  function addStorageStatus() {
    const adminCard = document.querySelector("#admin .card:nth-of-type(2)");
    if (!adminCard || document.getElementById("storageStatus")) return;
    const status = document.createElement("div");
    status.id = "storageStatus";
    status.className = "storage-status card";
    status.style.marginTop = "12px";
    status.style.padding = "12px";
    status.innerHTML = `<span id="storageStatusText">Checking offline storage…</span>`;
    adminCard.appendChild(status);
  }

  function updateStorageStatus() {
    const text = document.getElementById("storageStatusText");
    if (!text) return;
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      total += (localStorage.getItem(key) || "").length;
    }
    text.textContent = `Offline storage: ${(total / 1024).toFixed(1)} KB • ${navigator.onLine ? "Online" : "Offline mode"} • ${window.db?.length || 0} members`;
  }

  function improveSaveDates() {
    const originalSave = window.processSave;
    window.processSave = function () {
      const editId = document.getElementById("editId")?.value;
      const nameBeforeSave = normalizeText(
        document.getElementById("name")?.value,
      );
      const existing = editId
        ? window.db.find((record) => record.id === editId)
        : null;
      const result = originalSave();
      if (!nameBeforeSave) return result;
      const saved =
        existing || window.db.find((record) => record.name === nameBeforeSave);
      if (saved) {
        const now = new Date().toISOString();
        saved.createdAt = saved.createdAt || saved.timestamp || now;
        saved.updatedAt = now;
        window.safeSetItem ? window.safeSetItem(keyDb, window.db) : localStorage.setItem(keyDb, JSON.stringify(window.db));
      }
      updateStorageStatus();
      return result;
    };
  }

  function improveJamaatCompletion() {
    const originalComplete = window.completeJamaat;
    if (typeof originalComplete !== "function") return;
    window.completeJamaat = function () {
      const j = window.jamaats.find((x) => x.id === window.activeJamaatId);
      if (j) j.completedAt = j.completedAt || null;
      const result = originalComplete();
      if (j && j.completed) {
        j.completedAt = j.completedAt || (typeof window.getJamaatEndDate === "function" ? window.getJamaatEndDate(j) : new Date().toISOString().split("T")[0]);
        window.safeSetItem ? window.safeSetItem(keyJamaats, window.jamaats) : localStorage.setItem(keyJamaats, JSON.stringify(window.jamaats));
      }
      updateStorageStatus();
      return result;
    };
  }

  function addUndoJamaat() {
    const jamaatDetail = document.getElementById("jamaatDetail");
    if (!jamaatDetail || document.getElementById("undoJamaatBtn")) return;
    const undo = document.createElement("button");
    undo.type = "button";
    undo.id = "undoJamaatBtn";
    undo.className = "btn-sec hidden";
    undo.textContent = "UNDO COMPLETION";
    undo.setAttribute("aria-label", "Undo Jamaat completion");
    undo.title = "Undo Jamaat completion";
    undo.onclick = () => {
      const j = window.jamaats.find((x) => x.id === window.activeJamaatId);
      if (!j || !j.completed) return;
      window.showConfirm(
        "Undo Jamaat Completion",
        "Reopen this Jamaat and revert member progress from this completion?",
        () => {
          if (Array.isArray(j.completionSnapshot)) {
            j.completionSnapshot.forEach((snap) => {
              const p = window.db.find((x) => x.id === snap.id);
              if (!p) return;
              p.waqt = snap.prevWaqt;
              p.count = snap.prevCount;
              if (snap.prevMasturaatCounts) {
                p.masturaatCounts = { ...snap.prevMasturaatCounts };
              } else {
                delete p.masturaatCounts;
              }
            });
            delete j.completionSnapshot;
            if (typeof window.saveDB === "function") window.saveDB();
          }
          j.completed = false;
          j.completedAt = null;
          window.safeSetItem ? window.safeSetItem(keyJamaats, window.jamaats) : localStorage.setItem(keyJamaats, JSON.stringify(window.jamaats));
          if (typeof window.updateStats === "function") window.updateStats();
          if (typeof window.renderJamaats === "function")
            window.renderJamaats();
          if (typeof window.openJamaatDetail === "function")
            window.openJamaatDetail(j.id);
        },
      );
    };
    jamaatDetail.insertBefore(undo, document.getElementById("jdCompleteBtn"));
  }

  function updateUndoVisibility() {
    const undo = document.getElementById("undoJamaatBtn");
    if (!undo) return;
    const j = window.jamaats.find((x) => x.id === window.activeJamaatId);
    undo.classList.toggle("hidden", !j?.completed);
  }

  const originalOpenJamaat = window.openJamaatDetail;
  if (typeof originalOpenJamaat === "function") {
    window.openJamaatDetail = function (id) {
      const result = originalOpenJamaat(id);
      setTimeout(updateUndoVisibility, 0);
      return result;
    };
  }

  function improveImport() {
    window.importData = function (event) {
      const file = event.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const snapshot = JSON.parse(reader.result);
          const records = Array.isArray(snapshot.db)
            ? snapshot.db
            : Array.isArray(snapshot)
              ? snapshot
              : null;
          if (!records) {
            window.showToast("Invalid backup JSON format", "error");
            return;
          }
          const members = records.length;
          const message = `Preview: ${members} member records found in this backup. Confirm to merge new IDs with the current database; existing IDs are kept unchanged.`;
          window.showConfirm(
            `Backup Preview • ${members} members`,
            message,
            () => {
              mergeRestore(snapshot, records, true);
            },
          );
          const ok = document.getElementById("confirmOkBtn");
          const cancel = document.getElementById("confirmCancelBtn");
          ok.textContent = "MERGE BACKUP";
          cancel.textContent = "CANCEL";
          cancel.onclick = () =>
            (document.getElementById("confirmModal").style.display = "none");
          ok.onclick = () => {
            document.getElementById("confirmModal").style.display = "none";
            mergeRestore(snapshot, records, true);
          };
          ok.oncontextmenu = null;
        } catch (error) {
          window.showToast("Failed to parse JSON file", "error");
        }
      };
      reader.readAsText(file);
    };
  }

  function mergeRestore(snapshot, records, merge) {
    if (merge) {
      const current = new Map(
        window.db.map((record) => [
          normalizeText(record.id).toLowerCase(),
          record,
        ]),
      );
      records.forEach((record) => {
        const id = normalizeText(record.id).toLowerCase();
        if (id && !current.has(id)) current.set(id, record);
      });
      const merged = [...current.values()].map((record) => ({
        ...record,
        createdAt:
          record.createdAt || record.timestamp || new Date().toISOString(),
        updatedAt:
          record.updatedAt || record.timestamp || new Date().toISOString(),
      }));
      window.db.splice(0, window.db.length, ...merged);
      if (snapshot.config?.buildings) {
        snapshot.config.buildings.forEach((building) => {
          if (
            !window.config.buildings.find(
              (existing) =>
                normalizeText(existing.name).toLowerCase() ===
                normalizeText(building.name).toLowerCase(),
            )
          ) {
            window.config.buildings.push(building);
          }
        });
      }
      if (Array.isArray(snapshot.followups)) {
        const currentFu = new Map(
          (window.followups || []).map((f) => [String(f.id || ""), f]),
        );
        snapshot.followups.forEach((f) => {
          if (f?.id && !currentFu.has(String(f.id))) currentFu.set(String(f.id), f);
        });
        window.followups = [...currentFu.values()];
      }
    } else {
      window.db = records;
      window.config = snapshot.config || window.config;
      window.jamaats = snapshot.jamaats || [];
      window.followups = Array.isArray(snapshot.followups) ? snapshot.followups : [];
    }
    window.safeSetItem?.(keyDb, window.db);
    window.safeSetItem?.(keyConfig, window.config);
    window.safeSetItem?.(keyJamaats, window.jamaats);
    window.safeSetItem?.("COLONY_FOLLOWUPS_V1", window.followups || []);
    window.showToast("Backup merged safely", "success");
    setTimeout(() => location.reload(), 500);
  }

  function registerPWA() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () =>
        navigator.serviceWorker.register("./sw.js").catch(() => {}),
      );
    }
  }

  function keyboardDialogs() {
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      ["confirmModal", "profileModal"].forEach((id) => {
        const modal = document.getElementById(id);
        if (modal && modal.style.display === "flex")
          modal.style.display = "none";
      });
    });
  }

  function removeSlipFeature() {
    document.getElementById("slipModal")?.remove();
    document
      .querySelectorAll(
        '[onclick*="openSlipModal"], [onclick*="shareSlipWhatsApp"], [onclick*="closeSlip"]',
      )
      .forEach((el) => el.remove());
  }

  function addRequiredStars() {
    const compulsory = [
      ["name", "Full Name"],
      ["bldgSelect", "Building"],
      ["flat", "Flat No"],
    ];
    compulsory.forEach(([id, fallback]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.setAttribute("aria-required", "true");
      el.required = true;
      const label =
        el.closest(".input-group")?.querySelector("label") ||
        el.previousElementSibling;
      if (
        label &&
        label.tagName === "LABEL" &&
        !label.textContent.includes("*")
      ) {
        label.insertAdjacentHTML(
          "beforeend",
          ' <span class="required-star">*</span>',
        );
      } else if (label && !label.textContent.includes("*")) {
        label.textContent = fallback + " *";
        label.style.color = "#ed4956";
      }
    });
  }

  function setupStudentRules() {
    const kidStandards = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "Hifz"];
    const youthStandards = ["9th", "10th", "11th", "12th", "FY", "SY", "TY", "4th Year UG", "PG", "Hifz", "Aalim"];
    const std = document.getElementById("talbaaStd");
    const category = document.getElementById("slot2Select");
    const syncYouthWaqtOptions = () => {
      const youth = document.getElementById("youthWaqtSelect");
      if (!youth || typeof window.getTalbaaAllowedWaqts !== "function") return;
      const allowed = window.getTalbaaAllowedWaqts(std?.value, category?.value);
      const current = youth.value;
      youth.innerHTML = allowed.map((v) => `<option value="${v}">${v}</option>`).join("");
      if (allowed.includes(current)) youth.value = current;
    };
    if (std) {
      const renderStandards = () => {
        const isYouth = category?.value === "Youth";
        const options = isYouth ? youthStandards : kidStandards;
        const current = std.value;
        std.innerHTML = options.map((s) => `<option value="${s}">${s}</option>`).join("");
        if (options.includes(current)) std.value = current;
        syncYouthWaqtOptions();
      };
      renderStandards();
    }

    if (std) {
      std.addEventListener("change", () => {
        const kidGrade = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"].includes(std.value);
        const youthGrade = ["9th", "10th", "11th", "12th", "FY", "SY", "TY", "4th Year UG", "PG", "Aalim"].includes(std.value);
        if (kidGrade) category.value = "Kid";
        if (youthGrade) category.value = "Youth";
        if (typeof window.handleSlot2Change === "function") window.handleSlot2Change();
        const isYouth = category.value === "Youth";
        const options = isYouth ? youthStandards : kidStandards;
        const current = std.value;
        std.innerHTML = options.map((s) => `<option value="${s}">${s}</option>`).join("");
        if (options.includes(current)) std.value = current;
        syncYouthWaqtOptions();
      });
    }

    syncYouthWaqtOptions();
    const ageInput = document.getElementById("talbaaAge");
    if (ageInput) {
      ageInput.addEventListener("input", () => {
        const age = parseInt(ageInput.value, 10);
        if (age >= 15) {
          document.getElementById("slot2Select").value = "Youth";
          if (typeof window.handleSlot2Change === "function") window.handleSlot2Change();
        }
      });
    }

    const originalSlotChange = window.handleSlot2Change;
    if (typeof originalSlotChange === "function") {
      window.handleSlot2Change = function () {
        const result = originalSlotChange();
        if (document.getElementById("type")?.value === "Talbaa" && std) {
          const isYouth = category?.value === "Youth";
          const options = isYouth ? youthStandards : kidStandards;
          const current = std.value;
          std.innerHTML = options.map((s) => `<option value="${s}">${s}</option>`).join("");
          if (options.includes(current)) std.value = current;
        }
        return result;
      };
    }
  }

  function setupTypedAutocomplete(inputId, getOptions) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.removeAttribute("list");

    const group = input.closest(".input-group") || input.parentElement;
    group.style.position = "relative";
    let results = document.getElementById(`${inputId}Suggestions`);
    if (!results) {
      results = document.createElement("div");
      results.id = `${inputId}Suggestions`;
      results.className = "head-search-results hidden";
      group.appendChild(results);
    }

    input.addEventListener("input", () => {
      const term = normalizeText(input.value).toLowerCase();
      const options = getOptions().filter((value, index, array) =>
        value &&
        normalizeText(value).toLowerCase().includes(term) &&
        array.findIndex((item) => normalizeText(item).toLowerCase() === normalizeText(value).toLowerCase()) === index
      ).slice(0, 12);

      results.innerHTML = "";
      results.classList.toggle("hidden", !term || options.length === 0);
      options.forEach((value) => {
        const option = document.createElement("div");
        option.className = "head-search-option";
        option.textContent = value;
        option.addEventListener("mousedown", (event) => event.preventDefault());
        option.onclick = () => {
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          results.classList.add("hidden");
        };
        results.appendChild(option);
      });
    });

    input.addEventListener("blur", () => {
      setTimeout(() => results.classList.add("hidden"), 120);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") results.classList.add("hidden");
    });
  }

  function setupHeadOfHouseSearch() {
    const input = document.getElementById("headOfHouseSearch");
    const results = document.getElementById("headOfHouseResults");
    if (!input || !results) return;

    const group = input.closest(".input-group");
    if (group) group.style.position = "relative";

    input.addEventListener("input", () => {
      const term = normalizeText(input.value).toLowerCase();
      const memberType = document.getElementById("type")?.value;
      const allowAnyMard = memberType === "Masturaat";
      const matches = window.db
        .filter((record) =>
          record.type === "Mard" &&
          (allowAnyMard || record.isHouseHead === true) &&
          normalizeText(record.name).toLowerCase().includes(term),
        )
        .slice(0, 12);

      if (term) {
        const exact = matches.find((record) =>
          normalizeText(record.name).toLowerCase() === term,
        );
        if (exact) document.getElementById("linkId").value = exact.id;
      }

      results.innerHTML = "";
      results.classList.toggle("hidden", !term || matches.length === 0);
      matches.forEach((record) => {
        const option = document.createElement("div");
        option.className = "head-search-option";
        const escape = window.escapeHTML || ((value) => String(value ?? ""));
        option.innerHTML = `<strong>${escape(record.name)}</strong><br><small style="color:#aaa;">${escape(record.bldg || "")} ${record.wing ? "Wing " + escape(record.wing) : ""} • Floor ${escape(record.floor || "-")} • Flat ${escape(record.flat || "-")}</small>`;
        option.addEventListener("mousedown", (event) => event.preventDefault());
        option.onclick = () => {
          input.value = record.name;
          document.getElementById("linkId").value = record.id;
          results.classList.add("hidden");
          if (typeof window.fetchAddressFromLink === "function") {
            window.fetchAddressFromLink();
          }
          if (typeof window.updateDummyHeadButton === "function") {
            window.updateDummyHeadButton();
          }
        };
        results.appendChild(option);
      });
    });

    input.addEventListener("blur", () => {
      setTimeout(() => results.classList.add("hidden"), 120);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") results.classList.add("hidden");
    });
  }

  function setupAppSearchMenus() {
    const buildingInput = document.getElementById("bldgSelect");
    if (buildingInput) {
      buildingInput.removeAttribute("list");
      const group = buildingInput.closest(".input-group") || buildingInput.parentElement;
      group.style.position = "relative";
      let buildingResults = document.getElementById("bldgSelectSuggestions");
      if (!buildingResults) {
        buildingResults = document.createElement("div");
        buildingResults.id = "bldgSelectSuggestions";
        buildingResults.className = "head-search-results hidden";
        group.appendChild(buildingResults);
      }
      buildingInput.addEventListener("input", () => {
        const term = normalizeText(buildingInput.value).toLowerCase();
        buildingResults.innerHTML = "";
        if (!term) {
          buildingResults.classList.add("hidden");
          return;
        }
        const matches = (window.config?.buildings || []).filter((building) =>
          normalizeText(building.name).toLowerCase().includes(term),
        ).slice(0, 12);
        buildingResults.classList.toggle("hidden", matches.length === 0);
        matches.forEach((building) => {
          const records = window.db.filter((record) =>
            normalizeText(record.bldg).toLowerCase() === normalizeText(building.name).toLowerCase(),
          );
          const floors = [...new Set(records.map((record) => normalizeText(record.floor)).filter(Boolean))];
          const rooms = [...new Set(records.map((record) => normalizeText(record.flat)).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          const option = document.createElement("div");
          option.className = "head-search-option";
          const escape = window.escapeHTML || ((value) => String(value ?? ""));
          option.innerHTML = `<strong>${escape(building.name)}</strong><br><small style="color:#aaa;">Floors: ${escape(floors.join(", ") || "-")} • Rooms: ${escape(rooms.join(", ") || "-")}</small>`;
          option.addEventListener("mousedown", (event) => event.preventDefault());
          option.onclick = () => {
            buildingInput.value = building.name;
            if (typeof window.syncWings === "function") window.syncWings();
            buildingInput.dispatchEvent(new Event("input", { bubbles: true }));
            buildingResults.classList.add("hidden");
          };
          buildingResults.appendChild(option);
        });
      });
      buildingInput.addEventListener("blur", () => {
        setTimeout(() => buildingResults.classList.add("hidden"), 120);
      });
      buildingInput.addEventListener("keydown", (event) => {
        if (event.key === "Escape") buildingResults.classList.add("hidden");
      });
    }
    setupTypedAutocomplete("wingSelect", () => {
      const term = normalizeText(document.getElementById("bldgSelect")?.value).toLowerCase();
      return window.config?.buildings?.filter((b) => b.name.toLowerCase().includes(term)).flatMap((b) => b.wings) || [];
    });
    setupTypedAutocomplete("floor", () => {
      const building = normalizeText(document.getElementById("bldgSelect")?.value).toLowerCase();
      return window.db
        .filter((record) => !building || normalizeText(record.bldg).toLowerCase() === building)
        .map((record) => record.floor)
        .filter(Boolean);
    });
    setupTypedAutocomplete("flat", () => {
      const building = normalizeText(document.getElementById("bldgSelect")?.value).toLowerCase();
      const wing = normalizeText(document.getElementById("wingSelect")?.value).toLowerCase();
      return window.db
        .filter((record) =>
          (!building || normalizeText(record.bldg).toLowerCase() === building) &&
          (!wing || normalizeText(record.wing).toLowerCase() === wing),
        )
        .map((record) => record.flat)
        .filter(Boolean);
    });
    setupTypedAutocomplete("fBldgSelect", () => window.config?.buildings?.map((b) => b.name) || []);
    setupTypedAutocomplete("fWingSelect", () => window.config?.buildings?.flatMap((b) => b.wings) || []);
    setupTypedAutocomplete("sBldg", () => window.db.map((r) => r.bldg).filter(Boolean));
    setupTypedAutocomplete("sWing", () => window.db.map((r) => r.wing).filter(Boolean));
    setupTypedAutocomplete("sFlat", () => window.db.map((r) => r.flat).filter(Boolean));
    setupTypedAutocomplete("jdBldg", () => window.db.map((r) => r.bldg).filter(Boolean));
    setupTypedAutocomplete("jdWing", () => window.db.map((r) => r.wing).filter(Boolean));
    setupTypedAutocomplete("jdFlat", () => window.db.map((r) => r.flat).filter(Boolean));
    setupTypedAutocomplete("fuMember", () => window.db.map((r) => r.name).filter(Boolean));
  }

  function replaceQuickSearchWithDropdowns() {
    const buildingNames = [
      ...new Set(window.db.map((r) => normalizeText(r.bldg)).filter(Boolean)),
    ];
    const wings = [
      ...new Set(window.db.map((r) => normalizeText(r.wing)).filter(Boolean)),
    ];
    const flats = [
      ...new Set(window.db.map((r) => normalizeText(r.flat)).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    document.getElementById("searchBldgOptions").innerHTML = buildingNames.map((v) => `<option value="${v}"></option>`).join("");
    document.getElementById("searchWingOptions").innerHTML = wings.map((v) => `<option value="${v}"></option>`).join("");
    document.getElementById("searchFlatOptions").innerHTML = flats.map((v) => `<option value="${v}"></option>`).join("");
  }

  function setupTashqeelDropdowns() {
    const addCard = document.getElementById("jdAddCard");
    if (!addCard) return;
    const buildingNames = [
      ...new Set(window.db.map((r) => normalizeText(r.bldg)).filter(Boolean)),
    ];
    const wings = [
      ...new Set(window.db.map((r) => normalizeText(r.wing)).filter(Boolean)),
    ];
    const flats = [
      ...new Set(window.db.map((r) => normalizeText(r.flat)).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    document.getElementById("jdBldgOptions").innerHTML = buildingNames.map((v) => `<option value="${v}"></option>`).join("");
    document.getElementById("jdWingOptions").innerHTML = wings.map((v) => `<option value="${v}"></option>`).join("");
    document.getElementById("jdFlatOptions").innerHTML = flats.map((v) => `<option value="${v}"></option>`).join("");
  }

  window.refreshQuickSearchLists = () => {
    replaceQuickSearchWithDropdowns();
    setupTashqeelDropdowns();
  };

  document.addEventListener("mousedown", (event) => {
    document.querySelectorAll(".head-search-results").forEach((menu) => {
      if (!menu.parentElement?.contains(event.target)) menu.classList.add("hidden");
    });
  });

  const openNotes = new Set();
  function setupJamaatMemberNotes() {
    const original = window.renderJamaatMembers;
    if (typeof original !== "function") return;
    window.renderJamaatMembers = function () {
      const result = original();
      const j = window.jamaats.find((x) => x.id === window.activeJamaatId);
      if (!j) return result;
      const list = document.getElementById("jdMemberList");
      if (!list) return result;

      [...list.querySelectorAll(".check-row")].forEach((row, index) => {
        const member = j.members[index];
        if (!member || row.querySelector(".tashqeel-member-note")) return;
        const note = document.createElement("textarea");
        note.className = "tashqeel-member-note";
        note.placeholder = "Final notes for this member's Tashqeel...";
        note.value = member.notes || "";
        note.setAttribute(
          "aria-label",
          `Final Tashqeel notes for ${member.name}`,
        );
        const key = `${j.id}::${member.id}`;
        note.classList.toggle("hidden", !openNotes.has(key));
        const noteBtn = document.createElement("button");
        noteBtn.type = "button";
        noteBtn.className = "tashqeel-note-btn" + (member.notes ? " has-note" : "");
        noteBtn.innerHTML = '<svg class="btn-svg" aria-hidden="true"><use href="#svg-note"></use></svg>';
        noteBtn.title = "Final notes";
        noteBtn.setAttribute("aria-label", `Final notes for ${member.name}`);
        noteBtn.setAttribute("aria-expanded", String(openNotes.has(key)));
        noteBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          const show = note.classList.contains("hidden");
          note.classList.toggle("hidden", !show);
          noteBtn.setAttribute("aria-expanded", String(show));
          if (show) {
            openNotes.add(key);
            note.focus();
          } else {
            openNotes.delete(key);
          }
        });
        note.addEventListener("input", () => {
          member.notes = note.value;
          noteBtn.classList.toggle("has-note", !!note.value.trim());
          window.saveJamaats();
        });
        const tick = row.querySelector(".check-box");
        if (tick) tick.parentElement.insertBefore(noteBtn, tick);
        else row.appendChild(noteBtn);
        row.appendChild(note);
      });
      return result;
    };
  }

  function preventHouseHeadPromotion() {
    // Completion is owned by the inline completeJamaat() implementation.
    // This function intentionally does not wrap or replace it.
  }

  function blockDuplicateHouseHead() {
    const originalSave = window.processSave;
    if (typeof originalSave !== "function") return;
    window.processSave = function () {
      const type = document.getElementById("type")?.value;
      const editId = document.getElementById("editId")?.value;
      const nameBeforeSave = normalizeText(document.getElementById("name")?.value);
      const bldg = normalizeText(document.getElementById("bldgSelect")?.value);
      const wing = normalizeText(document.getElementById("wingSelect")?.value);
      const floor = normalizeText(document.getElementById("floor")?.value);
      const flat = normalizeText(document.getElementById("flat")?.value);
      const isHouseHead = document.getElementById("mardIsHead")?.checked;
      const linkId = normalizeText(document.getElementById("linkId")?.value);

      if (!bldg || !flat) {
        window.showToast("Building and Flat No are compulsory.", "error");
        return;
      }

      if (type === "Mard") {
        if (isHouseHead) {
          const existingHead = window.db.find(
            (record) =>
              record.id !== editId &&
              record.type === "Mard" &&
              record.isHouseHead === true &&
              normalizeText(record.bldg).toLowerCase() === bldg.toLowerCase() &&
              normalizeText(record.wing).toLowerCase() === wing.toLowerCase() &&
              normalizeText(record.floor).toLowerCase() === floor.toLowerCase() &&
              normalizeText(record.flat).toLowerCase() === flat.toLowerCase(),
          );
          if (existingHead) {
            window.showConfirm(
              "Head of House Already Exists",
              `A Head of the Family already exists for this house (${existingHead.name}). Saving as a normal entry.`,
              () => {
                document.getElementById("mardIsHead").checked = false;
                document.getElementById("linkId").value = existingHead.id;
                document.getElementById("headOfHouseSearch").value = existingHead.name;
                window.handleMardHeadChange();
                window.showToast("A Head of the Family already exists for this house. Saving as a normal entry.", "info");
                originalSave();
              },
            );
            return;
          }
        } else if (!linkId) {
          window.showToast("Link this Mard to the head of house, or tick Head of House.", "error");
          return;
        }
      }

      const result = originalSave();
      if (type === "Mard" && isHouseHead) {
        const headName = nameBeforeSave.toLowerCase();
        const head = window.db.find((record) =>
          record.type === "Mard" &&
          normalizeText(record.name).toLowerCase() === headName &&
          normalizeText(record.bldg).toLowerCase() === bldg.toLowerCase() &&
          normalizeText(record.wing).toLowerCase() === wing.toLowerCase() &&
          normalizeText(record.floor).toLowerCase() === floor.toLowerCase() &&
          normalizeText(record.flat).toLowerCase() === flat.toLowerCase(),
        );
        if (head) {
          window.db.forEach((record) => {
            if (record.type !== "Mard") return;
            const sameHouse =
              normalizeText(record.bldg).toLowerCase() === bldg.toLowerCase() &&
              normalizeText(record.wing).toLowerCase() === wing.toLowerCase() &&
              normalizeText(record.floor).toLowerCase() === floor.toLowerCase() &&
              normalizeText(record.flat).toLowerCase() === flat.toLowerCase();
            if (!sameHouse) return;
            record.isHouseHead = record.id === head.id;
            record.linkId = record.id === head.id ? "" : head.id;
          });
          if (typeof window.saveDB === "function") window.saveDB();
        }
      }
      return result;
    };
  }

  function setupMobileMenu() {
    const nav = document.querySelector("nav");
    if (!nav || nav.querySelector(".nav-toggle")) return;
    const items = [...nav.querySelectorAll(".nav-item")];
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "nav-toggle";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Open navigation menu");
    toggle.innerHTML =
      '<span class="nav-toggle-icon" aria-hidden="true"><span></span><span></span><span></span></span>' +
      '<span class="nav-toggle-text">Menu</span><span class="nav-toggle-current"></span>';
    nav.appendChild(toggle);

    items.forEach((item) => {
      item.setAttribute("role", "button");
      item.setAttribute("tabindex", "0");
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          item.click();
        }
      });
    });

    const setOpen = (open) => {
      nav.classList.toggle("menu-open", open);
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
    };
    const syncCurrent = () => {
      const active = nav.querySelector(".nav-item.active .nav-label");
      toggle.querySelector(".nav-toggle-current").textContent = active ? active.textContent : "";
    };

    toggle.addEventListener("click", () => setOpen(!nav.classList.contains("menu-open")));
    nav.addEventListener("click", (event) => {
      if (event.target.closest(".nav-item")) setOpen(false);
    });
    document.addEventListener("click", (event) => {
      if (!nav.contains(event.target)) setOpen(false);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && nav.classList.contains("menu-open")) {
        setOpen(false);
        toggle.focus();
      }
    });

    if (typeof window.navTo === "function") {
      const originalNavTo = window.navTo;
      window.navTo = function (...args) {
        const result = originalNavTo.apply(this, args);
        syncCurrent();
        return result;
      };
    }
    syncCurrent();
  }

  window.addEventListener("load", () => {
    setupMobileMenu();
    migrateDatabase();
    normalizeJamaats();
    duplicateWarning();
    addStorageStatus();
    improveSaveDates();
    improveJamaatCompletion();
    addUndoJamaat();
    improveImport();
    updateStorageStatus();
    removeSlipFeature();
    addRequiredStars();
    setupHeadOfHouseSearch();
    setupAppSearchMenus();
    setupStudentRules();
    replaceQuickSearchWithDropdowns();
    setupTashqeelDropdowns();
    setupJamaatMemberNotes();
    preventHouseHeadPromotion();
    blockDuplicateHouseHead();
  });

  window.updateStorageStatus = updateStorageStatus;
  registerPWA();
  keyboardDialogs();
})();
