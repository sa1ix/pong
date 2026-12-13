const socket = io();

// DOM
const menu = document.getElementById('menu');
const lobby = document.getElementById('lobby');
const gameScreen = document.getElementById('game-screen');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const overlay = document.getElementById('overlay');
const overlayText = document.getElementById('overlay-text');
const btnRestart = document.getElementById('btn-restart');
const btnMenu = document.getElementById('btn-menu');
const scoreLeftEl = document.getElementById('score-left');
const scoreRightEl = document.getElementById('score-right');
const roomCodeDisplay = document.getElementById('room-code-display');
const lobbyStatus = document.getElementById('lobby-status');
const playersList = document.getElementById('players-list');
const btnReady = document.getElementById('btn-ready');
const mobileControls = document.getElementById('mobile-controls');

// State
let mode = null; // 'ai' | 'multi'
let mySide = null;
let roomCode = null;
let gameState = null;
let localY = 205;
let aiY = 205;
let keys = {};
let animationId = null;
let isHost = false;

// Constants
const W = 800;
const H = 500;
const PADDLE_H = 90;
const PADDLE_W = 12;
const BALL_R = 8;

// ========== MENU ==========
document.getElementById('btn-ai').onclick = () => {
  mode = 'ai';
  startAIGame();
};

document.getElementById('btn-create').onclick = () => {
  const name = document.getElementById('player-name').value.trim() || 'Player';
  socket.emit('create-room', name, (res) => {
    if (res.success) {
      mode = 'multi';
      roomCode = res.code;
      mySide = res.side;
      isHost = true;
      showLobby();
    }
  });
};

document.getElementById('btn-join').onclick = () => {
  const code = document.getElementById('room-code').value.trim().toUpperCase();
  const name = document.getElementById('player-name').value.trim() || 'Player';
  if (!code) return alert('Введи код комнаты');

  socket.emit('join-room', { code, playerName: name }, (res) => {
    if (res.success) {
      mode = 'multi';
      roomCode = res.code;
      mySide = res.side;
      isHost = false;
      showLobby();
    } else {
      alert(res.error || 'Не удалось войти');
    }
  });
};

document.getElementById('btn-copy').onclick = () => {
  navigator.clipboard.writeText(roomCode).then(() => {
    const btn = document.getElementById('btn-copy');
    btn.textContent = 'Скопировано!';
    setTimeout(() => btn.textContent = 'Скопировать код', 1500);
  });
};

document.getElementById('btn-ready').onclick = () => {
  socket.emit('player-ready');
  btnReady.disabled = true;
  btnReady.textContent = 'Ожидание...';
};

document.getElementById('btn-leave').onclick = () => {
  location.reload();
};

btnMenu.onclick = () => location.reload();
btnRestart.onclick = () => {
  if (mode === 'ai') {
    startAIGame();
  } else {
    socket.emit('restart-game');
    overlay.classList.add('hidden');
    btnRestart.classList.add('hidden');
    btnReady.disabled = false;
    btnReady.textContent = 'Я готов!';
    showLobby();
  }
};

// ========== SOCKET EVENTS ==========
socket.on('player-joined', (data) => {
  updateLobbyPlayers(data.players);
  lobbyStatus.textContent = 'Оба игрока на месте! Нажмите «Я готов»';
});

socket.on('ready-update', (data) => {
  updateLobbyPlayers(data.players);
});

socket.on('game-start', (data) => {
  gameState = data;
  showGame();
  startRenderLoop();
});

socket.on('game-state', (data) => {
  gameState = data;
  scoreLeftEl.textContent = data.scores.left;
  scoreRightEl.textContent = data.scores.right;
});

socket.on('opponent-move', (data) => {
  // already handled via game-state mostly
});

socket.on('score-update', (data) => {
  if (gameState) {
    gameState.scores = data.scores;
    gameState.ball = data.ball;
  }
  scoreLeftEl.textContent = data.scores.left;
  scoreRightEl.textContent = data.scores.right;
});

socket.on('game-over', (data) => {
  const iWon = (data.winner === mySide);
  overlayText.textContent = iWon ? 'ПОБЕДА!' : 'ПОРАЖЕНИЕ';
  overlay.classList.remove('hidden');
  btnRestart.classList.remove('hidden');
});

socket.on('game-reset', () => {
  overlay.classList.add('hidden');
  btnRestart.classList.add('hidden');
  btnReady.disabled = false;
  btnReady.textContent = 'Я готов!';
  showLobby();
});

socket.on('player-left', () => {
  alert('Второй игрок вышел');
  location.reload();
});

// ========== LOBBY ==========
function showLobby() {
  menu.classList.add('hidden');
  gameScreen.classList.add('hidden');
  lobby.classList.remove('hidden');
  roomCodeDisplay.textContent = roomCode;
}

function updateLobbyPlayers(players) {
  const list = Object.values(players);
  playersList.innerHTML = list.map(p => {
    const ready = p.ready ? ' ✅' : ' ⏳';
    const you = (p.side === mySide) ? ' (ты)' : '';
    return `<div>${p.name}${you} — ${p.side === 'left' ? 'Левый' : 'Правый'}${ready}</div>`;
  }).join('');
}

// ========== GAME SCREEN ==========
function showGame() {
  menu.classList.add('hidden');
  lobby.classList.add('hidden');
  gameScreen.classList.remove('hidden');
  overlay.classList.add('hidden');

  // Show mobile controls on touch devices
  if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
    mobileControls.classList.remove('hidden');
  }

  localY = H / 2 - PADDLE_H / 2;
}

// ========== INPUT ==========
window.addEventListener('keydown', e => {
  keys[e.key] = true;
  if (['ArrowUp', 'ArrowDown', 'w', 'W', 's', 'S'].includes(e.key)) e.preventDefault();
});
window.addEventListener('keyup', e => keys[e.key] = false);

// Mouse / touch on canvas
canvas.addEventListener('mousemove', e => {
  if (mode === 'ai' || (mode === 'multi' && mySide)) {
    const rect = canvas.getBoundingClientRect();
    const scaleY = canvas.height / rect.height;
    localY = (e.clientY - rect.top) * scaleY - PADDLE_H / 2;
    localY = Math.max(0, Math.min(H - PADDLE_H, localY));
  }
});

canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const scaleY = canvas.height / rect.height;
  const touch = e.touches[0];
  localY = (touch.clientY - rect.top) * scaleY - PADDLE_H / 2;
  localY = Math.max(0, Math.min(H - PADDLE_H, localY));
}, { passive: false });

// Mobile buttons
let mobileDir = 0;
document.getElementById('btn-up').ontouchstart = () => mobileDir = -1;
document.getElementById('btn-up').ontouchend = () => mobileDir = 0;
document.getElementById('btn-down').ontouchstart = () => mobileDir = 1;
document.getElementById('btn-down').ontouchend = () => mobileDir = 0;
// also mouse for testing
document.getElementById('btn-up').onmousedown = () => mobileDir = -1;
document.getElementById('btn-up').onmouseup = () => mobileDir = 0;
document.getElementById('btn-down').onmousedown = () => mobileDir = 1;
document.getElementById('btn-down').onmouseup = () => mobileDir = 0;

// ========== AI MODE ==========
let aiBall = { x: 400, y: 250, vx: 6, vy: 3 };
let aiScores = { left: 0, right: 0 };
let aiRunning = false;

function startAIGame() {
  mode = 'ai';
  mySide = 'left';
  aiScores = { left: 0, right: 0 };
  scoreLeftEl.textContent = '0';
  scoreRightEl.textContent = '0';
  resetAIBall();
  localY = H / 2 - PADDLE_H / 2;
  aiY = H / 2 - PADDLE_H / 2;
  showGame();
  aiRunning = true;
  startRenderLoop();
}

function resetAIBall(dir = 1) {
  aiBall = {
    x: W / 2,
    y: H / 2,
    vx: dir * (5 + Math.random() * 2),
    vy: (Math.random() - 0.5) * 6
  };
}

function updateAI() {
  // Simple AI: follow ball with lag and occasional error
  const target = aiBall.y - PADDLE_H / 2;
  const speed = 4.5;
  if (Math.abs(aiY - target) > 8) {
    if (aiY < target) aiY += speed;
    else aiY -= speed;
  }
  // small random error
  if (Math.random() < 0.02) aiY += (Math.random() - 0.5) * 30;
  aiY = Math.max(0, Math.min(H - PADDLE_H, aiY));
}

function updateAIPhysics() {
  // Keyboard / mobile for player
  const speed = 7;
  if (keys['ArrowUp'] || keys['w'] || keys['W'] || mobileDir === -1) localY -= speed;
  if (keys['ArrowDown'] || keys['s'] || keys['S'] || mobileDir === 1) localY += speed;
  localY = Math.max(0, Math.min(H - PADDLE_H, localY));

  // Ball
  aiBall.x += aiBall.vx;
  aiBall.y += aiBall.vy;

  if (aiBall.y - BALL_R <= 0 || aiBall.y + BALL_R >= H) {
    aiBall.vy *= -1;
  }

  // Left paddle (player)
  if (aiBall.x - BALL_R <= 20 + PADDLE_W && aiBall.x > 20 &&
      aiBall.y > localY && aiBall.y < localY + PADDLE_H && aiBall.vx < 0) {
    aiBall.vx *= -1.08;
    const hit = (aiBall.y - localY) / PADDLE_H - 0.5;
    aiBall.vy += hit * 5;
  }

  // Right paddle (AI)
  if (aiBall.x + BALL_R >= W - 20 - PADDLE_W && aiBall.x < W - 20 &&
      aiBall.y > aiY && aiBall.y < aiY + PADDLE_H && aiBall.vx > 0) {
    aiBall.vx *= -1.08;
    const hit = (aiBall.y - aiY) / PADDLE_H - 0.5;
    aiBall.vy += hit * 5;
  }

  // Score
  if (aiBall.x < 0) {
    aiScores.right++;
    scoreRightEl.textContent = aiScores.right;
    if (aiScores.right >= 7) {
      endAIGame(false);
      return;
    }
    resetAIBall(1);
  } else if (aiBall.x > W) {
    aiScores.left++;
    scoreLeftEl.textContent = aiScores.left;
    if (aiScores.left >= 7) {
      endAIGame(true);
      return;
    }
    resetAIBall(-1);
  }

  updateAI();
}

function endAIGame(won) {
  aiRunning = false;
  overlayText.textContent = won ? 'ПОБЕДА НАД РОБОТОМ!' : 'РОБОТ ПОБЕДИЛ';
  overlay.classList.remove('hidden');
  btnRestart.classList.remove('hidden');
}

// ========== RENDER ==========
function startRenderLoop() {
  if (animationId) cancelAnimationFrame(animationId);

  function loop() {
    if (mode === 'ai' && aiRunning) {
      updateAIPhysics();
      drawAI();
    } else if (mode === 'multi' && gameState) {
      // Send local paddle position
      if (keys['ArrowUp'] || keys['w'] || keys['W'] || mobileDir === -1) localY -= 7;
      if (keys['ArrowDown'] || keys['s'] || keys['S'] || mobileDir === 1) localY += 7;
      localY = Math.max(0, Math.min(H - PADDLE_H, localY));
      socket.emit('paddle-move', localY);

      drawMulti();
    }
    animationId = requestAnimationFrame(loop);
  }
  loop();
}

function drawBackground() {
  // Dark bg already on canvas
  ctx.fillStyle = '#0d0d1a';
  ctx.fillRect(0, 0, W, H);

  // Center line
  ctx.strokeStyle = '#1a1a3a';
  ctx.setLineDash([12, 12]);
  ctx.beginPath();
  ctx.moveTo(W / 2, 0);
  ctx.lineTo(W / 2, H);
  ctx.stroke();
  ctx.setLineDash([]);

  // Glow center circle
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 40, 0, Math.PI * 2);
  ctx.strokeStyle = '#1a1a3a';
  ctx.stroke();
}

function drawPaddle(x, y, color) {
  // Glow
  ctx.shadowColor = color;
  ctx.shadowBlur = 18;
  ctx.fillStyle = color;
  ctx.fillRect(x, y, PADDLE_W, PADDLE_H);
  ctx.shadowBlur = 0;
}

function drawBall(x, y) {
  ctx.shadowColor = '#00f0ff';
  ctx.shadowBlur = 20;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, BALL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}

function drawAI() {
  drawBackground();
  drawPaddle(20, localY, '#00f0ff');          // player
  drawPaddle(W - 20 - PADDLE_W, aiY, '#ff00aa'); // AI
  drawBall(aiBall.x, aiBall.y);
}

function drawMulti() {
  if (!gameState) return;
  drawBackground();

  const players = gameState.players;
  for (const id in players) {
    const p = players[id];
    const x = p.side === 'left' ? 20 : W - 20 - PADDLE_W;
    // Use localY for own paddle for responsiveness
    const y = (p.side === mySide) ? localY : p.y;
    const color = p.side === 'left' ? '#00f0ff' : '#ff00aa';
    drawPaddle(x, y, color);
  }

  if (gameState.ball) {
    drawBall(gameState.ball.x, gameState.ball.y);
  }
}

// Prevent scrolling on mobile
document.body.addEventListener('touchmove', e => {
  if (e.target === canvas || mobileControls.contains(e.target)) {
    e.preventDefault();
  }
}, { passive: false });
