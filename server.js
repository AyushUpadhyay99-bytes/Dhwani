/**
 * Dhwani (ध्वनि) - Lightweight, Ultra-Simple Synchronized Audio Streaming Web App
 * Server implementation using Node.js, Express, Socket.io, Multer, and QRCode
 */

const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const QRCode = require('qrcode');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: { origin: '*' },
  pingInterval: 10000,
  pingTimeout: 5000,
});

let PORT = parseInt(process.env.PORT, 10) || 3000;
const UPLOADS_DIR = path.join(__dirname, 'uploads');

// Ensure uploads folder exists
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Middleware
app.use(cors());
app.use(express.json());

// Disable caching for HTML and dynamic assets so browser always loads updated interface
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOADS_DIR, {
  setHeaders: (res) => {
    // Enable range requests and caching for fast audio decoding
    res.set('Accept-Ranges', 'bytes');
    res.set('Cache-Control', 'public, max-age=3600');
  }
}));

// Multer storage for uploaded audio tracks
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E6);
    cb(null, uniqueSuffix + '-' + safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB max
  fileFilter: (req, file, cb) => {
    // Accept audio MIME types and common extensions
    if (file.mimetype.startsWith('audio/') || /\.(mp3|wav|aac|m4a|ogg|flac|weba)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Only audio files (MP3, WAV, AAC, M4A, OGG, FLAC) are supported.'));
    }
  }
});

/**
 * Automatically determine the true local LAN IPv4 address
 * Ignores 127.0.0.1, Docker, VirtualBox, WSL, Hyper-V, vEthernet, etc.
 */
function getLanIpAddresses() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  const ignoreRegex = /docker|vbox|virtualbox|vmware|vethernet|wsl|hyper-v|tailscale|loopback|pseudo/i;
  const wifiRegex = /wi-?fi|wlan|wireless/i;
  const ethRegex = /ethernet|eth|en/i;

  for (const name of Object.keys(interfaces)) {
    if (ignoreRegex.test(name)) continue;

    for (const iface of interfaces[name]) {
      // Must be IPv4 and not loopback/internal
      const isIPv4 = iface.family === 'IPv4' || iface.family === 4;
      if (!isIPv4 || iface.internal) continue;

      // Filter out link-local auto-assigned 169.254.x.x
      if (iface.address.startsWith('169.254.')) continue;

      let score = 10;
      if (wifiRegex.test(name)) score = 100;
      else if (ethRegex.test(name)) score = 80;
      else if (name.toLowerCase().includes('local area connection*')) score = 20;

      // Bonus for standard private LAN subnets
      if (iface.address.startsWith('192.168.') || iface.address.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(iface.address)) {
        score += 15;
      }

      candidates.push({
        name,
        address: iface.address,
        score
      });
    }
  }

  // Sort descending by score
  candidates.sort((a, b) => b.score - a.score);

  return candidates;
}

function getPrimaryLanIp() {
  if (process.env.HOST_IP) {
    return process.env.HOST_IP;
  }
  const candidates = getLanIpAddresses();
  if (candidates.length > 0) {
    return candidates[0].address;
  }
  return '127.0.0.1';
}

// In-Memory Room State Storage
const rooms = new Map();

function getOrCreateRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      roomId,
      isBroadcasting: false,
      broadcasterSocketId: null,
      currentTrack: null, // { url, name, size, duration }
      playback: {
        isPlaying: false,
        startAtServerTime: 0,
        trackPosition: 0, // seconds
        serverTimeAtEvent: 0
      },
      hostSocketId: null,
      listeners: new Set()
    });
  }
  return rooms.get(roomId);
}

// Routes
app.get('/', (req, res) => {
  res.redirect('/host');
});

app.get('/host', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'host.html'));
});

app.get('/join', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'client.html'));
});

// Network & QR code metadata API
app.get('/api/info', async (req, res) => {
  const lanIp = getPrimaryLanIp();
  const allIps = getLanIpAddresses();
  const roomId = req.query.room || 'dhwani-live';

  // Detect if accessed via a public cloud host / domain (e.g. Render, Railway)
  const hostHeader = req.headers.host;
  const isCloudOrDomain = hostHeader && !hostHeader.startsWith('localhost') && !hostHeader.startsWith('127.0.0.1') && !/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(hostHeader);
  const protocol = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');

  let joinUrl;
  if (isCloudOrDomain) {
    joinUrl = `${protocol}://${hostHeader}/join?room=${encodeURIComponent(roomId)}`;
  } else {
    joinUrl = `http://${lanIp}:${PORT}/join?room=${encodeURIComponent(roomId)}`;
  }

  try {
    const qrDataUrl = await QRCode.toDataURL(joinUrl, {
      width: 360,
      margin: 4,
      errorCorrectionLevel: 'H',
      color: {
        dark: '#000000',
        light: '#ffffff'
      }
    });

    res.json({
      lanIp: isCloudOrDomain ? hostHeader : lanIp,
      allIps: isCloudOrDomain ? [{ name: 'Cloud Host', address: hostHeader, score: 100 }] : allIps,
      port: PORT,
      roomId,
      joinUrl,
      qrDataUrl
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate QR code' });
  }
});

// QR Code on the fly for custom IP or host
app.get('/api/qr', async (req, res) => {
  const roomId = req.query.room || 'dhwani-live';
  const hostHeader = req.headers.host;
  const isCloudOrDomain = hostHeader && !hostHeader.startsWith('localhost') && !hostHeader.startsWith('127.0.0.1') && !/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(hostHeader);
  const protocol = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');

  let joinUrl;
  if (req.query.ip) {
    joinUrl = `http://${req.query.ip}:${PORT}/join?room=${encodeURIComponent(roomId)}`;
  } else if (isCloudOrDomain) {
    joinUrl = `${protocol}://${hostHeader}/join?room=${encodeURIComponent(roomId)}`;
  } else {
    joinUrl = `http://${getPrimaryLanIp()}:${PORT}/join?room=${encodeURIComponent(roomId)}`;
  }

  try {
    const qrDataUrl = await QRCode.toDataURL(joinUrl, {
      width: 360,
      margin: 4,
      errorCorrectionLevel: 'H',
      color: {
        dark: '#000000',
        light: '#ffffff'
      }
    });
    res.json({ joinUrl, qrDataUrl });
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate QR code' });
  }
});

// Audio file upload endpoint
app.post('/api/upload', upload.single('audio'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No audio file provided' });
  }

  const fileUrl = `/uploads/${req.file.filename}`;
  res.json({
    success: true,
    fileUrl,
    fileName: req.file.originalname,
    size: req.file.size
  });
});

// Socket.io Real-Time Synchronization Engine
io.on('connection', (socket) => {
  let userRoomId = null;
  let userRole = 'listener';

  // 1. High-Precision Clock Offset Estimation (Ping/Pong)
  // Client measures: RTT = t1 - t0; offset = serverReceiveTime - (t0 + RTT / 2)
  socket.on('sync-ping', (data) => {
    socket.emit('sync-pong', {
      clientSendTime: data ? data.clientSendTime : 0,
      serverReceiveTime: Date.now()
    });
  });

  // 2. Joining Room
  socket.on('join-room', ({ roomId, role }) => {
    userRoomId = roomId || 'dhwani-live';
    userRole = role || 'listener';

    socket.join(userRoomId);
    const room = getOrCreateRoom(userRoomId);

    if (userRole === 'host') {
      room.hostSocketId = socket.id;
    } else {
      room.listeners.add(socket.id);
    }

    // Send current room state to joining device
    socket.emit('room-state', {
      roomId: room.roomId,
      isBroadcasting: room.isBroadcasting,
      currentTrack: room.currentTrack,
      playback: room.playback,
      serverTime: Date.now(),
      listenersCount: room.listeners.size
    });

    // Notify all in room of current listener count
    io.to(userRoomId).emit('listener-count', {
      count: room.listeners.size
    });

    // If a listener joined and broadcaster is live, notify broadcaster to stream to them
    if (userRole === 'listener' && room.isBroadcasting && room.broadcasterSocketId) {
      io.to(room.broadcasterSocketId).emit('listener-wants-stream', {
        listenerId: socket.id
      });
    }
  });

  // 3. Host loads track
  socket.on('track-loaded', ({ roomId, track }) => {
    const room = getOrCreateRoom(roomId || userRoomId);
    room.currentTrack = track;
    room.playback = {
      isPlaying: false,
      startAtServerTime: 0,
      trackPosition: 0,
      serverTimeAtEvent: Date.now()
    };

    io.to(room.roomId).emit('track-loaded', {
      track: room.currentTrack,
      playback: room.playback,
      serverTime: Date.now()
    });
  });

  // 4. Host presses Play
  // Future target timestamp scheduled to give all clients buffer & alignment headroom (500-600ms)
  socket.on('play', ({ roomId, trackPosition, leadTimeMs }) => {
    const room = getOrCreateRoom(roomId || userRoomId);
    const lead = Math.max(300, leadTimeMs || 600);
    const now = Date.now();
    const startAt = now + lead;

    room.playback = {
      isPlaying: true,
      startAtServerTime: startAt,
      trackPosition: Math.max(0, trackPosition || 0),
      serverTimeAtEvent: now
    };

    io.to(room.roomId).emit('play', {
      startAt,
      trackPosition: room.playback.trackPosition,
      serverTime: now
    });
  });

  // 5. Host presses Pause
  socket.on('pause', ({ roomId, trackPosition }) => {
    const room = getOrCreateRoom(roomId || userRoomId);
    const now = Date.now();

    room.playback = {
      isPlaying: false,
      startAtServerTime: 0,
      trackPosition: Math.max(0, trackPosition || 0),
      serverTimeAtEvent: now
    };

    io.to(room.roomId).emit('pause', {
      trackPosition: room.playback.trackPosition,
      serverTime: now
    });
  });

  // 6. Host Seeks
  socket.on('seek', ({ roomId, trackPosition, isPlaying, leadTimeMs }) => {
    const room = getOrCreateRoom(roomId || userRoomId);
    const now = Date.now();
    const lead = isPlaying ? Math.max(300, leadTimeMs || 600) : 0;
    const startAt = isPlaying ? now + lead : 0;

    room.playback = {
      isPlaying: !!isPlaying,
      startAtServerTime: startAt,
      trackPosition: Math.max(0, trackPosition || 0),
      serverTimeAtEvent: now
    };

    io.to(room.roomId).emit('seek', {
      trackPosition: room.playback.trackPosition,
      isPlaying: room.playback.isPlaying,
      startAt,
      serverTime: now
    });
  });

  // 7. Live System Audio WebRTC Broadcasting
  socket.on('broadcaster-start', ({ roomId }) => {
    const room = getOrCreateRoom(roomId || userRoomId);
    room.isBroadcasting = true;
    room.broadcasterSocketId = socket.id;
    io.to(room.roomId).emit('broadcaster-status', {
      isBroadcasting: true,
      broadcasterId: socket.id
    });
  });

  socket.on('broadcaster-stop', ({ roomId }) => {
    const room = getOrCreateRoom(roomId || userRoomId);
    room.isBroadcasting = false;
    room.broadcasterSocketId = null;
    io.to(room.roomId).emit('broadcaster-status', {
      isBroadcasting: false
    });
  });

  socket.on('request-broadcast-stream', ({ roomId }) => {
    const room = getOrCreateRoom(roomId || userRoomId);
    if (room.isBroadcasting && room.broadcasterSocketId) {
      io.to(room.broadcasterSocketId).emit('listener-wants-stream', {
        listenerId: socket.id
      });
    }
  });

  socket.on('signal-offer', ({ to, offer }) => {
    io.to(to).emit('signal-offer', {
      from: socket.id,
      offer
    });
  });

  socket.on('signal-answer', ({ to, answer }) => {
    io.to(to).emit('signal-answer', {
      from: socket.id,
      answer
    });
  });

  socket.on('signal-candidate', ({ to, candidate }) => {
    io.to(to).emit('signal-candidate', {
      from: socket.id,
      candidate
    });
  });

  // Client explicitly taps "Stop Listening"
  socket.on('leave-room', ({ roomId }) => {
    const rId = roomId || userRoomId;
    if (rId && rooms.has(rId)) {
      const room = rooms.get(rId);
      socket.leave(rId);
      if (room.listeners.has(socket.id)) {
        room.listeners.delete(socket.id);
        io.to(rId).emit('listener-count', { count: room.listeners.size });
      }
      if (room.broadcasterSocketId && room.broadcasterSocketId !== socket.id) {
        io.to(room.broadcasterSocketId).emit('listener-disconnected', { listenerId: socket.id });
      }
    }
  });

  // 8. Disconnection
  socket.on('disconnect', () => {
    if (userRoomId && rooms.has(userRoomId)) {
      const room = rooms.get(userRoomId);
      if (room.broadcasterSocketId === socket.id) {
        room.isBroadcasting = false;
        room.broadcasterSocketId = null;
        io.to(userRoomId).emit('broadcaster-status', { isBroadcasting: false });
      }
      if (room.listeners.has(socket.id)) {
        room.listeners.delete(socket.id);
        io.to(userRoomId).emit('listener-count', {
          count: room.listeners.size
        });
      }
      // Notify host that listener left so peer connection can be cleaned up
      if (room.broadcasterSocketId && room.broadcasterSocketId !== socket.id) {
        io.to(room.broadcasterSocketId).emit('listener-disconnected', { listenerId: socket.id });
      }
    }
  });
});

// Robust check to ensure port is free on both 127.0.0.1 and 0.0.0.0
function isPortFree(port) {
  return new Promise((resolve) => {
    const client = new net.Socket();
    client.setTimeout(200);
    client.once('connect', () => {
      client.destroy();
      resolve(false); // Already occupied
    });
    client.once('timeout', () => {
      client.destroy();
      resolve(false);
    });
    client.once('error', () => {
      const tester = net.createServer();
      tester.once('error', () => resolve(false));
      tester.once('listening', () => {
        tester.close(() => resolve(true));
      });
      tester.listen(port, '0.0.0.0');
    });
    client.connect(port, '127.0.0.1');
  });
}

async function findAvailablePort(startPort) {
  let port = startPort;
  while (!(await isPortFree(port))) {
    console.warn(`⚠️  Port ${port} is in use by another app. Trying port ${port + 1}...`);
    port++;
  }
  return port;
}

// Start Server with automatic free port detection (or strict cloud port)
async function start() {
  if (process.env.PORT) {
    PORT = parseInt(process.env.PORT, 10);
  } else {
    PORT = await findAvailablePort(PORT);
  }

  server.listen(PORT, '0.0.0.0', () => {
    const lanIp = getPrimaryLanIp();
    console.log(`\n======================================================`);
    console.log(`  🎵 Dhwani (ध्वनि) - Synchronized Audio Streamer`);
    console.log(`======================================================`);
    console.log(`  Local Host UI:     http://localhost:${PORT}/host`);
    console.log(`  Network Host UI:   http://${lanIp}:${PORT}/host`);
    console.log(`  Mobile Join Link:  http://${lanIp}:${PORT}/join?room=dhwani-live`);
    console.log(`======================================================\n`);
  });
}

start().catch(console.error);
