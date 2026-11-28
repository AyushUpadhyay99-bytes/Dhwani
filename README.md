# 🎵 Dhwani (ध्वनि) — Live System Audio & Music Streamer

**Dhwani** is an ultra-low-latency local network (Wi-Fi / LAN) audio streamer. It captures **any and all sound played on your host PC** (Spotify, YouTube, VLC, browser tabs, media players, games) and broadcasts it in real time to connected phones, tablets, and laptops over WebRTC and Socket.io.

---

## ⚡ Core Highlights

1. **Zero Drag & Drop Required (Live Host Audio Capture):**
   - Directly captures your host PC's audio output (stereo system loopback) using browser display media audio standards.
   - Any music or video you play on your computer is instantly piped to all connected listener devices.

2. **Ultra-Low Latency (< 40ms) WebRTC LAN Streaming:**
   - Broadcasts audio via direct WebRTC peer-to-peer connections over your local Wi-Fi.
   - High-fidelity stereo Opus (48kHz) with virtually zero delay.

3. **Mobile Autoplay & AudioContext Unlock:**
   - Dedicated mobile listener UI featuring a full-screen **"Tap to Join & Sync"** card.
   - Primes mobile audio engines (iOS Safari & Android Chrome) with a silent micro-buffer on user touch to comply with mobile autoplay restrictions.

4. **Instant QR Code Joining:**
   - Automatically detects your true Wi-Fi / LAN IPv4 address.
   - Generates a QR code directly on the Host screen for quick mobile camera scanning.

---

## 🚀 How to Run and Use

### 1. Start the Server
In the project directory terminal:
```bash
npm start
```

### 2. Start Broadcasting (Host PC)
1. Open **[http://localhost:3000/host](http://localhost:3000/host)** in Google Chrome or Microsoft Edge.
2. Click the big gradient button: **"🎙️ Start Broadcasting System Audio"**.
3. In the browser sharing dialog:
   - Select the **"Entire Screen"** tab.
   - **Important:** Make sure to check the checkbox at the bottom left: **"Also share system audio"**.
   - Click **Share**.
4. The live frequency visualizer will start dancing with whatever music or audio you play on your PC!

### 3. Connect Speakers (Phones, Tablets, Other Laptops)
1. Ensure your phone or other devices are connected to the **same Wi-Fi network**.
2. Scan the **QR code** on the host screen (or type the displayed URL into mobile Safari or Chrome).
3. Tap **"🔊 Tap to Join & Sync"**.
4. Your phone is now a wireless speaker playing all audio from your PC in real-time!

---

## 📂 Project Structure

```text
dhwani/
├── public/
│   ├── host.html      # Host UI with system audio capture & WebRTC broadcaster
│   ├── client.html    # Mobile listener UI with WebRTC player & visualizer
│   └── style.css      # Dark glassmorphism styling & visualizer components
├── uploads/           # Standalone file upload staging (optional)
├── server.js          # Express & Socket.io WebRTC signaling server
├── package.json       # Project dependencies & scripts
└── README.md          # Documentation
```
