# PHANTOM LENS — AR Ghost Camera

เว็บเกม AR กล้องถ่ายรูปผีสำหรับมือถือ (HTML / CSS / JS แบบแยกไฟล์ พร้อมอัปโหลดขึ้น GitHub Pages)

## โครงสร้างไฟล์
- `index.html` — หน้าจอทั้งหมด (Intro, Lobby, AR Camera, Exorcist Monitor, Polaroid, PIN & Dashboard)
- `css/styles.css` — สไตล์แนวตั้งสำหรับมือถือ (Portrait-first), แอนิเมชันผีพุ่ง 4 ทิศทาง และเอฟเฟกต์หน้าจอสั่น
- `js/config.js` — ค่าตั้งต้น, LocalStorage และ IndexedDB สำหรับเก็บไฟล์เสียง/PNG
- `js/audio-engine.js` — Web Audio API 3 มิติ (`StereoPannerNode`) + ระบบสังเคราะห์เสียงเริ่มต้นและเล่นไฟล์ MP3/WAV
- `js/camera-luminance.js` — กล้องหลัง, ตรวจจับความสว่าง 3x3, และสร้างภาพโพลารอยด์
- `js/ghost-engine.js` — แสดงตาสีแดง/เงาผีในมุมมืด และระบบพุ่ง 4 ทิศทาง
- `js/sensors.js` — GPS, เข็มทิศ, คำนวณระยะทางเป็นเมตร และมุมแพนเสียงซ้าย-ขวา
- `js/firebase-service.js` — เชื่อมต่อ Firebase Realtime Database (Spark Plan) พร้อม `onDisconnect` และ Equal Ghost Split
- `js/dashboard.js` — แดชบอร์ดตั้งค่าและอัปโหลดสื่อ (ล็อกด้วย PIN)
- `js/app.js` — ตัวควบคุมหลักของเกม

## วิธีอัปโหลดขึ้น GitHub Pages
1. อัปโหลดไฟล์ทั้งหมดในโฟลเดอร์นี้ขึ้น GitHub Repository
2. ไปที่ **Settings → Pages** เลือก Branch `main` (โฟลเดอร์ `/root`) แล้วกด Save
3. เปิดลิงก์ HTTPS บนมือถือ (จำเป็นสำหรับสิทธิ์กล้องและ GPS)

## วิธีใส่รูป คลิปผี และเสียงให้ "ทุกเครื่อง" เห็นและได้ยินเหมือนกัน
1. นำไฟล์เสียง (`.mp3` / `.wav`) ใส่ในโฟลเดอร์ `assets/audio/` และไฟล์รูป/GIF/วิดีโอผี (`.png` / `.gif` / `.mp4`) ใส่ในโฟลเดอร์ `assets/ghosts/`
2. แก้ไขไฟล์ `assets/manifest.json` เพื่อระบุชื่อไฟล์ เช่น:
```json
{
  "audio": {
    "whisper": "assets/audio/whisper.mp3",
    "laugh": "assets/audio/laugh.mp3",
    "static": "assets/audio/static.mp3"
  },
  "shadows": ["assets/ghosts/shadow1.png"],
  "eyes": ["assets/ghosts/eyes1.png"],
  "ghosts": {
    "ghost_1": { "type": "image", "src": "assets/ghosts/ghost1.gif" },
    "ghost_2": { "type": "video", "src": "assets/ghosts/ghost2.mp4" }
  }
}
```
3. อัปโหลด (Commit & Push) ขึ้น GitHub — ทุกเครื่องที่เปิดลิงก์ GitHub Pages จะโหลดไฟล์ชุดเดียวกันทันที

## วิธีตั้งค่า Firebase Realtime Database (Spark Plan ฟรี)
1. สร้างโปรเจกต์บน [Firebase Console](https://console.firebase.google.com/) และเปิดใช้ **Realtime Database** (โหมด Test หรือตั้ง Rules ให้เข้าถึง `rooms`)
2. คัดลอก `firebaseConfig` JSON มาวางในหน้า **แดชบอร์ดตั้งค่า (รูปเฟืองหน้าแรก) → แท็บ โหมดเพื่อน & Firebase** แล้วกดบันทึก
