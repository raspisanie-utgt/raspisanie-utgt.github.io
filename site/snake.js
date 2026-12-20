// Праздничная версия пасхалки. Как и в обычной игре, семь находок открывают «67».
(function () {
  "use strict";
  var N = 15, GOAL = 7, el, cv, ctx, info, timer, snake, dir, queue, food, eaten, state, cell, touch;
  var hint, action, pause, message, victory, sheet, unit, resizeFrame, previous, grace;
  var painted = new Uint8Array(N * N);

  function build() {
    el = document.createElement(typeof HTMLDialogElement === "function" ? "dialog" : "div");
    el.className = "snake";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-labelledby", "snake-title");
    // Подставляется при сборке, вместе со стилями и векторным фоном.
    el.innerHTML = SNAKE_MARKUP;
    cv = el.querySelector("canvas");
    ctx = cv.getContext("2d");
    info = el.querySelector(".snake-info");
    hint = el.querySelector(".snake-hint");
    action = el.querySelector(".snake-action");
    pause = el.querySelector(".snake-pause");
    message = el.querySelector(".snake-message");
    victory = el.querySelector(".snake-win");
    el.querySelector(".snake-close").addEventListener("click", close);
    victory.addEventListener("click", close);
    el.addEventListener("cancel", function (event) { event.preventDefault(); close(); });
    action.addEventListener("click", play);
    pause.addEventListener("click", togglePause);
    cv.addEventListener("click", play);
    // Свайпы только внутри игры. Обычный тап по кнопке не поворачивает змейку.
    el.addEventListener("touchstart", function (e) {
      e.stopPropagation();
      touch = e.touches.length === 1 && !e.target.closest("button") ?
        { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    }, { passive: true });
    el.addEventListener("touchmove", function (e) { e.stopPropagation(); }, { passive: true });
    el.addEventListener("touchcancel", function () { touch = null; });
    el.addEventListener("touchend", function (e) {
      e.stopPropagation();
      if (!touch || state === "won") return;
      var dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
      touch = null;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
      steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? [1, 0] : [-1, 0]) : (dy > 0 ? [0, 1] : [0, -1]));
    });
  }

  var KEYS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
    KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0] };
  function onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    var d = KEYS[e.code] || KEYS[e.key];
    if (d) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) steer(d);
    } else if ((e.key === " " || e.key === "Enter") && !(e.target.closest && e.target.closest("button"))) {
      e.preventDefault();
      if (e.repeat) return;
      if (state === "play") togglePause(); else play();
    }
  }

  function steer(d) {
    if (state === "won") return;
    if (state !== "play") play();
    turn(d);
    if (grace && queue.length) { clearTimeout(timer); step(); }
  }

  // Повороты — очередью (до 3): быстрые «вверх, влево» за один шаг не теряются. Каждый поворот
  // сверяется с предыдущим в очереди: развернуться назад в себя нельзя, повтор того же направления не нужен.
  function turn(d) {
    var last = queue.length ? queue[queue.length - 1] : dir;
    if ((d[0] === -last[0] && d[1] === -last[1]) || (d[0] === last[0] && d[1] === last[1])) return;
    if (queue.length < 3) queue.push(d);
  }

  function size() {
    if (!el) return;
    var style = getComputedStyle(el);
    var w = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    var h = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    var wide = w >= 420 && h < 510 && w > h * 1.15;
    var room = wide ? Math.min(w - 234, h - 52) : Math.min(w - 36, h - (w < 345 ? 182 : 221));
    cell = Math.max(8, Math.floor(Math.min(room, 510) / N));
    var side = cell * N;
    el.classList.toggle("sn-wide", wide);
    el.classList.toggle("sn-tight", !wide && side < 345);
    el.classList.toggle("sn-small", !wide && side < 285);
    el.classList.toggle("sn-tiny", !wide && side <= 225);
    el.classList.toggle("sn-low", !wide && h - side < 300 && w - side < 180);
    el.style.setProperty("--sn-side", side + "px");
    el.style.setProperty("--sn-cell", cell + "px");
    // У высокого DPR нет смысла хранить несколько миллионов прозрачных пикселей.
    var light = navigator.deviceMemory <= 2 || navigator.hardwareConcurrency <= 2;
    var next = Math.min(light ? 32 : 44, Math.round(cell * Math.min(devicePixelRatio || 1, light ? 1.5 : 2)));
    if (sheet && next === unit) return;
    unit = next;
    cv.width = cv.height = unit * N;
    sheet = sprites(unit);
    painted.fill(0);
    draw();
  }

  function onResize() {
    if (!resizeFrame) resizeFrame = requestAnimationFrame(function () { resizeFrame = 0; size(); });
  }

  function place() {
    do { food = [Math.floor(Math.random() * N), Math.floor(Math.random() * N)]; }
    while (snake.some(function (p) { return p[0] === food[0] && p[1] === food[1]; }));
  }

  function score() {
    info.textContent = eaten + " / " + GOAL;
    info.setAttribute("aria-label", "Подарков собрано " + eaten + " из " + GOAL);
  }

  function mode(next) {
    clearTimeout(timer);
    grace = false;
    state = next;
    el.dataset.mode = state;
    var keys = matchMedia("(hover: hover)").matches;
    var playing = state === "play", paused = state === "paused", over = state === "over";
    pause.hidden = !playing && !paused;
    pause.setAttribute("aria-label", paused ? "Продолжить" : "Пауза");
    victory.hidden = state !== "won";
    message.hidden = !paused && !over;
    message.textContent = paused ? "Пауза" : over ? "Врезалась!" : "";
    action.hidden = playing;
    action.querySelector("span").textContent = paused ? "Продолжить" : state === "ready" ? "Играть" : "Ещё раз";
    hint.textContent = over || state === "won"
      ? (keys ? "Пробел — заново · Esc — выйти" : over ? "Свайп — играть заново" : "Нажмите на 67 для выхода")
      : paused ? (keys ? "Пробел — продолжить" : "Коснитесь поля для игры")
      : (keys ? "Стрелки или WASD" : "Поворот свайпом");
  }

  function reset(ready) {
    snake = [[7, 7], [6, 7], [5, 7]];
    dir = [1, 0];
    queue = [];
    eaten = 0;
    if (ready) food = [10, 5]; else place();
    score();
    if (sheet) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      painted.fill(0);
      draw();
    }
  }

  function play() {
    if (!el || state === "play") return;
    if (state === "over" || state === "won") reset(false);
    mode("play");
    cv.focus({preventScroll:true});
    schedule();
  }

  function togglePause() {
    if (state === "paused") { play(); return; }
    if (state !== "play") return;
    mode("paused");
    cv.focus({preventScroll:true});
  }

  function schedule() {
    clearTimeout(timer);
    grace = false;
    if (state === "play" && !document.hidden) timer = setTimeout(step, Math.max(95, 170 - eaten * 10));
  }

  function step() {
    grace = false;
    if (state !== "play" || document.hidden) return;
    if (queue.length) dir = queue.shift();
    var head = [snake[0][0] + dir[0], snake[0][1] + dir[1]];
    var hit = head[0] < 0 || head[1] < 0 || head[0] >= N || head[1] >= N ||
      snake.some(function (p, i) { return i < snake.length - 1 && p[0] === head[0] && p[1] === head[1]; });
    if (hit) { mode("over"); return; }
    snake.unshift(head);
    if (head[0] === food[0] && head[1] === food[1]) {
      eaten++;
      score();
      if (eaten >= GOAL) { draw(); mode("won"); return; }
      place();
    } else paint(snake.pop(), 0);
    draw();
    schedule();
  }

  // Поле и ёлки статичны. Обновляются только клетки, где сменился рисунок.
  function paint(p, tile) {
    var k = p[1] * N + p[0];
    if (painted[k] === tile) return;
    var x = p[0] * unit, y = p[1] * unit;
    if (painted[k]) ctx.clearRect(x, y, unit, unit);
    if (tile) ctx.drawImage(sheet, (tile-1)*unit, 0, unit, unit, x, y, unit, unit);
    painted[k] = tile;
  }

  function draw() {
    if (eaten < GOAL) paint(food, 8);
    paint(snake[0], dir[0] === 1 ? 4 : dir[0] === -1 ? 5 : dir[1] === 1 ? 6 : 7);
    for (var i = 1; i < snake.length; ++i) {
      paint(snake[i], i === 1 ? 3 : i === snake.length - 1 ? 1 : 2);
    }
  }

  // Восемь маленьких спрайтов создаются один раз на размер поля.
  function sprites(px) {
    var atlas = document.createElement("canvas");
    atlas.width = 8 * px;
    atlas.height = px;
    var c = atlas.getContext("2d"), scale = px / 32;
    function frame(n) { c.setTransform(scale, 0, 0, scale, n * px, 0); }
    function fill(color, path) { c.fillStyle = color; c.fill(new Path2D(path)); }
    function dot(x, y, r, color) {
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = color; c.fill();
    }
    function segment(n, r) {
      frame(n);
      dot(16, 17, r, "#129a84");
      dot(16, 15, r-1, n === 0 ? "#65d994" : "#75ef99");
      dot(12, 10, 3, "#ceffbf");
      dot(21, 18, 2, "#3ec684");
    }
    segment(0, 11); segment(1, 14); segment(2, 14);
    fill("#f44456", "M3 11Q16 3 28 10L29 21Q19 27 3 21Z");
    fill("#fff1cc", "M6 10L11 8 19 23 14 23ZM18 7L23 8 29 18 27 22 25 22Z");
    for (var n=3; n<7; ++n) {
      frame(n);
      if (n === 4) { c.translate(32,0); c.scale(-1,1); }
      if (n > 4) { c.translate(16,16); c.rotate(n === 5 ? Math.PI/2 : -Math.PI/2); c.translate(-16,-16); }
      fill("#ff688c","M25 21L32 19 30 22 32 25 25 24Z");
      fill("#7dfa98","M3 17Q4 7 15 7Q25 7 26 15Q30 19 28 25Q24 31 12 30Q1 28 3 17");
      fill("#d6ff9d","M8 25Q15 29 28 23Q27 30 14 30Z");
      dot(18,16,4.2,"#08282e"); dot(19,14.7,1.35,"white"); dot(25,21,1.25,"#16423b");
      dot(10,21,2.4,"#ff9195");
      fill("#ff4555","M3 10Q6 -4 20 2L25 8 7 13 9 6Z");
      fill("white","M4 10Q13 4 25 6L26 10Q13 10 5 15Z");
      dot(3.5,7.5,3.2,"white");
    }
    frame(7);
    fill("#e42549","M4 11H28V27Q28 30 25 30H7Q4 30 4 27Z");
    fill("#ff5c66","M2 10H30V16H2Z");
    fill("#ffcf42","M13 10H19V30H13Z");
    fill("#ffdf66","M16 8C7 -7 0 8 10 10H22C32 8 25 -7 16 8");
    fill("#fff5bb","M13 9H19V16H13Z");
    return atlas;
  }

  function open(ready) {
    if (el || document.querySelector(ready ? "dialog[open]:not(#picker)" : "dialog[open]")) return;
    previous = document.activeElement;
    build();
    document.body.appendChild(el);
    document.documentElement.classList.add("snake-on");
    document.dispatchEvent(new CustomEvent("wintercover", {detail:true}));
    if (el.showModal) el.showModal();
    else el.setAttribute("open", "");
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("resize", onResize);
    reset(ready);
    mode(ready ? "ready" : "play");
    size();
    cv.focus({preventScroll:true});
    // Прямая ссылка ждёт команды. При обычном входе даём время сориентироваться.
    if (!ready && !document.hidden) {
      grace = true;
      timer = setTimeout(step, 1050);
    }
  }

  function close() {
    if (!el) return;
    clearTimeout(timer);
    cancelAnimationFrame(resizeFrame);
    resizeFrame = 0;
    state = "closed";
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("visibilitychange", schedule);
    window.removeEventListener("resize", onResize);
    if (el.close) el.close();
    el.remove();
    cv.width = cv.height = sheet.width = sheet.height = 1;
    el = cv = ctx = sheet = info = hint = pause = action = message = victory = touch = null;
    document.documentElement.classList.remove("snake-on");
    document.dispatchEvent(new CustomEvent("wintercover", {detail:false}));
    if (previous && previous.isConnected) previous.focus({preventScroll:true});
    previous = null;
    document.dispatchEvent(new Event("snakeclose"));
  }

  window.Snake = { open: open };
})();
