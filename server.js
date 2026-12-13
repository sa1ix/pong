const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

// In-memory rooms
const rooms = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function createRoomState() {
  return {
    players: {},          // socketId -> { side: 'left'|'right', y: number, ready: boolean, name: string }
    ball: { x: 400, y: 250, vx: 5, vy: 3, radius: 8 },
    scores: { left: 0, right: 0 },
    status: 'waiting',    // waiting | playing | finished
    winner: null,
    width: 800,
    height: 500,
    paddleHeight: 90,
    paddleWidth: 12
  };
}

io.on('connection', (socket) => {
  console.log('Player connected:', socket.id);

  // Create a new room
  socket.on('create-room', (playerName, callback) => {
    let code;
    do {
      code = generateRoomCode();
    } while (rooms.has(code));

    const room = createRoomState();
    room.players[socket.id] = {
      side: 'left',
      y: room.height / 2 - room.paddleHeight / 2,
      ready: false,
      name: playerName || 'Player 1'
    };

    rooms.set(code, room);
    socket.join(code);
    socket.roomCode = code;
    socket.side = 'left';

    console.log(`Room ${code} created by ${socket.id}`);
    callback({ success: true, code, side: 'left' });
  });

  // Join existing room
  socket.on('join-room', (data, callback) => {
    const { code, playerName } = data;
    const room = rooms.get(code?.toUpperCase());

    if (!room) {
      return callback({ success: false, error: 'Комната не найдена' });
    }

    if (Object.keys(room.players).length >= 2) {
      return callback({ success: false, error: 'Комната уже заполнена' });
    }

    if (room.status === 'playing') {
      return callback({ success: false, error: 'Игра уже идёт' });
    }

    room.players[socket.id] = {
      side: 'right',
      y: room.height / 2 - room.paddleHeight / 2,
      ready: false,
      name: playerName || 'Player 2'
    };

    socket.join(code.toUpperCase());
    socket.roomCode = code.toUpperCase();
    socket.side = 'right';

    // Notify both players
    io.to(code.toUpperCase()).emit('player-joined', {
      players: room.players,
      status: room.status
    });

    console.log(`${socket.id} joined room ${code}`);
    callback({ success: true, code: code.toUpperCase(), side: 'right' });
  });

  // Player ready
  socket.on('player-ready', () => {
    const code = socket.roomCode;
    const room = rooms.get(code);
    if (!room || !room.players[socket.id]) return;

    room.players[socket.id].ready = true;

    const playerIds = Object.keys(room.players);
    const allReady = playerIds.length === 2 && playerIds.every(id => room.players[id].ready);

    io.to(code).emit('ready-update', { players: room.players });

    if (allReady) {
      // Start game
      room.status = 'playing';
      room.scores = { left: 0, right: 0 };
      resetBall(room);

      io.to(code).emit('game-start', {
        ball: room.ball,
        scores: room.scores,
        players: room.players
      });

      // Start game loop for this room
      startGameLoop(code);
    }
  });

  // Paddle movement
  socket.on('paddle-move', (y) => {
    const code = socket.roomCode;
    const room = rooms.get(code);
    if (!room || !room.players[socket.id] || room.status !== 'playing') return;

    const paddleH = room.paddleHeight;
    room.players[socket.id].y = Math.max(0, Math.min(room.height - paddleH, y));

    // Broadcast only opponent position (or both for simplicity)
    socket.to(code).emit('opponent-move', {
      side: socket.side,
      y: room.players[socket.id].y
    });
  });

  // Restart game (after finish)
  socket.on('restart-game', () => {
    const code = socket.roomCode;
    const room = rooms.get(code);
    if (!room) return;

    // Reset ready flags
    Object.values(room.players).forEach(p => p.ready = false);
    room.status = 'waiting';
    room.winner = null;
    room.scores = { left: 0, right: 0 };

    io.to(code).emit('game-reset', { players: room.players });
  });

  socket.on('disconnect', () => {
    const code = socket.roomCode;
    if (!code) return;

    const room = rooms.get(code);
    if (!room) return;

    delete room.players[socket.id];

    if (Object.keys(room.players).length === 0) {
      // Stop loop and delete room
      if (room.loopInterval) clearInterval(room.loopInterval);
      rooms.delete(code);
      console.log(`Room ${code} deleted`);
    } else {
      // Notify remaining player
      room.status = 'waiting';
      if (room.loopInterval) {
        clearInterval(room.loopInterval);
        room.loopInterval = null;
      }
      io.to(code).emit('player-left', { players: room.players });
    }

    console.log('Player disconnected:', socket.id);
  });
});

function resetBall(room, direction = null) {
  room.ball.x = room.width / 2;
  room.ball.y = room.height / 2;
  const speed = 6;
  const angle = (Math.random() * Math.PI / 3) - Math.PI / 6; // -30 to 30 deg
  const dir = direction || (Math.random() > 0.5 ? 1 : -1);
  room.ball.vx = dir * speed * Math.cos(angle);
  room.ball.vy = speed * Math.sin(angle);
}

function startGameLoop(code) {
  const room = rooms.get(code);
  if (!room) return;

  // Clear previous if any
  if (room.loopInterval) clearInterval(room.loopInterval);

  room.loopInterval = setInterval(() => {
    if (room.status !== 'playing') {
      clearInterval(room.loopInterval);
      room.loopInterval = null;
      return;
    }

    const ball = room.ball;
    const { width, height, paddleHeight, paddleWidth } = room;

    // Move ball
    ball.x += ball.vx;
    ball.y += ball.vy;

    // Top / bottom walls
    if (ball.y - ball.radius <= 0 || ball.y + ball.radius >= height) {
      ball.vy *= -1;
      ball.y = Math.max(ball.radius, Math.min(height - ball.radius, ball.y));
    }

    // Left paddle
    const leftPlayer = Object.values(room.players).find(p => p.side === 'left');
    if (leftPlayer) {
      if (
        ball.x - ball.radius <= 20 + paddleWidth &&
        ball.x - ball.radius >= 20 &&
        ball.y >= leftPlayer.y &&
        ball.y <= leftPlayer.y + paddleHeight &&
        ball.vx < 0
      ) {
        ball.vx *= -1.05; // slight speed up
        ball.vx = Math.min(ball.vx, 12);
        // Add some spin based on hit position
        const hitPos = (ball.y - leftPlayer.y) / paddleHeight - 0.5;
        ball.vy += hitPos * 4;
      }
    }

    // Right paddle
    const rightPlayer = Object.values(room.players).find(p => p.side === 'right');
    if (rightPlayer) {
      if (
        ball.x + ball.radius >= width - 20 - paddleWidth &&
        ball.x + ball.radius <= width - 20 &&
        ball.y >= rightPlayer.y &&
        ball.y <= rightPlayer.y + paddleHeight &&
        ball.vx > 0
      ) {
        ball.vx *= -1.05;
        ball.vx = Math.max(ball.vx, -12);
        const hitPos = (ball.y - rightPlayer.y) / paddleHeight - 0.5;
        ball.vy += hitPos * 4;
      }
    }

    // Scoring
    if (ball.x < 0) {
      room.scores.right += 1;
      if (room.scores.right >= 7) {
        endGame(code, 'right');
        return;
      }
      resetBall(room, 1);
      io.to(code).emit('score-update', { scores: room.scores, ball: room.ball });
    } else if (ball.x > width) {
      room.scores.left += 1;
      if (room.scores.left >= 7) {
        endGame(code, 'left');
        return;
      }
      resetBall(room, -1);
      io.to(code).emit('score-update', { scores: room.scores, ball: room.ball });
    }

    // Broadcast state ~30 times per second is enough, but we run at 60
    io.to(code).emit('game-state', {
      ball: room.ball,
      players: room.players,
      scores: room.scores
    });
  }, 1000 / 60);
}

function endGame(code, winnerSide) {
  const room = rooms.get(code);
  if (!room) return;

  room.status = 'finished';
  room.winner = winnerSide;
  if (room.loopInterval) {
    clearInterval(room.loopInterval);
    room.loopInterval = null;
  }

  io.to(code).emit('game-over', {
    winner: winnerSide,
    scores: room.scores,
    players: room.players
  });
}

server.listen(PORT, () => {
  console.log(`Neon Pong server running on port ${PORT}`);
});
