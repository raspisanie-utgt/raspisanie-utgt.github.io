(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UTGTRoomSurvey = factory();
})(typeof window === 'object' ? window : null, function () {
  'use strict';

  const days = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
  const neverKey = 'utgt-room-survey-never';
  const skipKey = 'utgt-room-survey-skip';
  const missing = /^(?:\?|[12]-\?)?$/;
  const unknown = /^(?:\?+|[-—–]|неизвест(?:но|ен)|не указан[оа]?|уточняется|предмет уточняется|преподаватель уточняется)?$/i;
  const endpoint = 'https://utgt-survey.konstantingrumeza.workers.dev/vote';
  const endDate = '2027-01-11'; // Temporary collection for this semester only.
  const notClassroom = /разговоры о важном|учебная практика|производственная практика|преддипломная практика/i;
  const types = {
    room: ['кабинет', 'В каком кабинете проходит пара?', 'Только корпус и номер кабинета, например ', '1-25', 12],
    teacher: ['преподавателя', 'Кто ведёт пару?', 'Только фамилия преподавателя. Без имени, инициалов и контактов.', 'Фамилия', 40],
    subject: ['предмет', 'Какая пара стоит в расписании?', 'Только название предмета. Не пишите имена и контакты.', 'Название предмета', 100]
  };

  function questions(schedule, group, date, period, answered = () => false) {
    if (!group || !schedule || schedule.group !== group || schedule.verified !== true || !schedule.days || !date ||
        !period || !period.validFrom || !period.validTo || date < period.validFrom || date > period.validTo || date > endDate) return [];
    const result = [];
    const seen = new Set();
    for (let day = 1; day <= 6; day++) {
      const rows = schedule.days[day];
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const room = String(row.room || '').trim();
        const subject = typeof row.subject === 'string' ? row.subject.trim() : '';
        const lessons = row.lessons;
        const teacher = String(row.teacher || '').trim();
        if (row.cancelled || subject.includes(' / ') || teacher.includes('/') || notClassroom.test(subject) ||
            !Array.isArray(lessons) || !lessons.length || !lessons.every(n => Number.isInteger(n) && n >= 1 && n <= 12) ||
            lessons.some((n, i) => i && n !== lessons[i - 1] + 1) ||
            (row.week != null && row.week !== 1 && row.week !== 2)) continue;
        // A competing row can describe a subgroup or a corrected room for the same slot.
        if (rows.some(other => other && other !== row && Array.isArray(other.lessons) &&
            (!row.week || !other.week || row.week === other.week) && other.lessons.some(n => lessons.includes(n)))) continue;
        const kinds = [];
        if (unknown.test(subject)) kinds.push('subject');
        else {
          if (unknown.test(teacher)) kinds.push('teacher');
          if (missing.test(room)) kinds.push('room');
        }
        for (const kind of kinds) {
          // A changed timetable must invalidate a pending answer for the old slot.
          const basis = [group, period.validFrom, day, lessons, row.week || 0, kind, subject, teacher, room].join('|');
          let hash = 2166136261;
          for (let i = 0; i < basis.length; i++) hash = Math.imul(hash ^ basis.charCodeAt(i), 16777619);
          const key = kind + '-' + (hash >>> 0).toString(36);
          if (seen.has(key) || answered(key)) continue;
          seen.add(key);
          result.push({ key, kind, day, lessons, subject: kind === 'subject' ? '' : subject,
            week: row.week || 0, building: room.includes('-') ? room[0] : '' });
        }
      }
    }
    return result.slice(0, 3);
  }

  function slot(q) {
    const [a, b] = q.lessons;
    const time = q.lessons.length === 2 && a % 2 && b === a + 1
      ? (b / 2) + '-я пара' : 'уроки ' + q.lessons.join(', ');
    return days[q.day - 1] + ', ' + time + (q.week ? ', ' + q.week + '-я неделя' : '') +
      (q.subject ? ' · ' + q.subject : '');
  }

  function roomNumber(input, building) {
    const value = String(input || '').trim().toUpperCase().replace(/[–—−]/g, '-').replace(/\s*-\s*/g, '-');
    if (!value) return { valid: true, value: '' };
    const match = /^([12])-[1-9]\d{0,2}[А-ЯA-Z]?$/.exec(value);
    return match && (!building || match[1] === building) ? { valid: true, value } : { valid: false, value: '' };
  }

  function answerFor(q, input) {
    if (typeof input !== 'string') return { valid: false, value: '' };
    if (q.kind === 'room') return roomNumber(input, q.building);
    const value = input.trim().replace(/ +/g, ' ');
    if (!value) return { valid: true, value: '' };
    if (q.kind === 'teacher' && value.length <= 40 && /^[а-яё]{2,}(?:-[а-яё]{2,})?$/i.test(value)) {
      return { valid: true, value: value.toLowerCase().replace(/(^|-)[а-яё]/g, s => s.toUpperCase()) };
    }
    if (q.kind === 'subject' && value.length <= 100 && /^[а-яё]{2}[а-яё ,()–-]*$/i.test(value)) {
      return { valid: true, value: value[0].toUpperCase() + value.slice(1).toLowerCase() };
    }
    return { valid: false, value: '' };
  }

  function mount(win, doc) {
    const panel = doc.getElementById('roomSurvey');
    if (!panel) return { select() {}, update() {} };
    const form = doc.getElementById('roomSurveyForm');
    const fields = doc.getElementById('roomSurveyFields');
    const open = doc.getElementById('roomSurveyOpen');
    const status = doc.getElementById('roomSurveyStatus');
    const send = form.querySelector('button[type="submit"]');
    const answers = new Map();
    let group = null;
    let signature = '';
    let rows = [];
    let submission = null;
    const ballot = (key, value) => {
      const name = 'utgt-survey-' + key;
      if (value) answers.set(key, value);
      try {
        if (value) win.localStorage.setItem(name, value);
        if (answers.get(key) === 'sent') return 'sent';
        return win.localStorage.getItem(name) || answers.get(key);
      } catch (_) { return answers.get(key); }
    };
    const preference = (store, key, write) => {
      try {
        if (write) win[store].setItem(key, '1');
        return win[store].getItem(key) === '1';
      } catch (_) { return false; }
    };
    let dismissed = preference('sessionStorage', skipKey) || preference('localStorage', neverKey);

    function clear() {
      panel.hidden = true;
      form.hidden = true;
      open.hidden = false;
      open.setAttribute('aria-expanded', 'false');
      fields.textContent = '';
      status.hidden = true;
      status.textContent = '';
      submission = null;
      rows = [];
      send.disabled = true;
      send.textContent = 'Отправить';
      signature = '';
    }

    function dismiss(permanent) {
      dismissed = true;
      preference('sessionStorage', skipKey, true);
      if (permanent) preference('localStorage', neverKey, true);
      clear();
    }

    function notice(text) {
      status.hidden = !text;
      status.textContent = text;
    }

    function validate() {
      const list = rows.map(({ question, input }) => answerFor(question, input.value));
      send.disabled = !!submission || !list.some(a => a.value) || list.some(a => !a.valid);
    }

    function add(question, index) {
      const label = doc.createElement('label');
      const input = doc.createElement('input');
      const message = doc.createElement('small');
      const id = 'roomSurveyAnswer' + index;
      const [, prompt, hint, placeholder, length] = types[question.kind];
      input.id = label.htmlFor = id;
      input.type = 'text';
      input.maxLength = length;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = question.kind === 'room' && question.building ? question.building + '-7' : placeholder;
      const context = doc.createElement('span');
      context.textContent = slot(question);
      label.append(context, prompt);
      message.id = id + 'Hint';
      const instruction = hint + (question.kind === 'room' ? input.placeholder + '.' : '');
      message.textContent = instruction;
      input.setAttribute('aria-describedby', message.id);
      input.addEventListener('input', () => {
        const valid = answerFor(question, input.value).valid;
        input.setAttribute('aria-invalid', String(!valid));
        message.textContent = (valid ? '' : 'Проверьте ответ. ') + instruction;
        notice('');
        validate();
      });
      rows.push({ question, input });
      fields.append(label, input, message);
    }

    open.addEventListener('click', () => {
      open.setAttribute('aria-expanded', 'true');
      open.hidden = true;
      form.hidden = false;
      fields.querySelector('input').focus();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      validate();
      if (send.disabled || !group || !signature || panel.hidden || form.hidden) return;
      if (win.navigator.onLine === false) return notice('Нет интернета. Ответ не отправлен.');
      const votes = [];
      for (const { question, input } of rows) {
        const { value } = answerFor(question, input.value);
        if (!value) continue;
        const key = question.key;
        const id = ballot(key) || ballot(key, win.crypto.randomUUID());
        if (id !== 'sent') votes.push({ key, id, value });
      }
      if (!votes.length) { clear(); return; }
      const controller = new AbortController();
      submission = controller;
      const timeout = win.setTimeout(() => controller.abort(), 15000);
      send.disabled = true;
      send.textContent = 'Отправляем…';
      rows.forEach(row => { row.input.readOnly = true; });
      notice('');
      try {
        const response = await win.fetch(endpoint, {
          method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
          headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ group, votes })
        });
        if (response.status === 409 || response.status === 410) {
          if (submission === controller) {
            form.hidden = true;
            notice(response.status === 410 ? 'Сбор подсказок завершён.' :
              'Расписание обновилось. Перезагрузите страницу, чтобы проверить вопрос.');
          }
          return;
        }
        if (!response.ok || (await response.json()).ok !== true) throw new Error();
        votes.forEach(vote => ballot(vote.key, 'sent'));
        if (submission !== controller) return;
        form.hidden = true;
        fields.textContent = '';
        rows = [];
        notice('Спасибо! Подсказка отправлена автору на проверку.');
      } catch (_) {
        if (submission === controller) notice('Не удалось подтвердить отправку. Попробуйте ещё раз позже.');
      } finally {
        win.clearTimeout(timeout);
        if (submission === controller) {
          submission = null;
          rows.forEach(row => { row.input.readOnly = false; });
          send.textContent = 'Отправить';
          validate();
        }
      }
    });
    doc.getElementById('roomSurveySkip').addEventListener('click', () => dismiss(false));
    doc.getElementById('roomSurveyNever').addEventListener('click', () => dismiss(true));
    win.addEventListener('storage', event => {
      if (event.key === neverKey && event.newValue === '1') dismiss(false);
    });

    return {
      select(next) { if (group !== next) { group = next; clear(); } },
      update(schedule, date, period) {
        if (dismissed) return;
        const list = questions(schedule, group, date, period, key => ballot(key) === 'sent');
        if (!list.length) { clear(); return; }
        const next = JSON.stringify([schedule.source, list.map(question => question.key)]);
        if (next === signature) return;
        clear();
        signature = next;
        open.textContent = (list.length === 1 ? 'Подсказать ' + types[list[0].kind][0] : 'Уточнить расписание') + ' · ' + group;
        doc.getElementById('roomSurveyTitle').textContent = (list.length === 1 ? 'Вопрос для ' : 'Вопросы для ') + group.replace('-', '‑');
        list.forEach(add);
        panel.hidden = false;
      }
    };
  }

  return { mount, questions, roomNumber, answerFor, slot };
});
