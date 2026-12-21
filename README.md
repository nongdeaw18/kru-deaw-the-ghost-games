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

## วิธีตั้งค่า Firebase Realtime Database (Spark Plan ฟรี)
1. สร้างโปรเจกต์บน [Firebase Console](https://console.firebase.google.com/) และเปิดใช้ **Realtime Database** (โหมด Test หรือตั้ง Rules ให้เข้าถึง `rooms`)
2. คัดลอก `firebaseConfig` JSON มาวางในหน้า **แดชบอร์ดตั้งค่า (รูปเฟืองหน้าแรก) → แท็บ โหมดเพื่อน & Firebase** แล้วกดบันทึก
