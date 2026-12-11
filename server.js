const express = require('express');
const { Pool } = require('pg');

const app = express();
app.use(express.json({ limit: '6mb' }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, app: 'TEST PRODUCT BY MEGA', db: 'connected' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>TEST PRODUCT BY MEGA</title>
      <style>
        body { margin: 0; font-family: Tahoma, Arial, sans-serif; background: #0f291e; color: #ffffff; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
        .card { background: #163829; border: 1px solid #c69c6d; border-radius: 14px; padding: 28px; max-width: 460px; width: 92%; text-align: center; box-shadow: 0 12px 30px rgba(0,0,0,0.35); }
        h1 { margin: 0 0 8px; color: #e6c29f; font-size: 22px; }
        p { margin: 0 0 18px; color: #d8e6df; font-size: 14px; line-height: 1.7; }
        button { background: #c69c6d; color: #0f291e; border: none; padding: 10px 18px; border-radius: 8px; font-weight: bold; cursor: pointer; font-size: 14px; }
        button:hover { background: #d9b287; }
        .status { margin-top: 14px; font-size: 13px; color: #9be7c4; }
      </style>
    </head>
    <body>
      <div class="card">
        <h1>TEST PRODUCT BY MEGA</h1>
        <p>منصة الاختبار الافتراضي للمنتجات والنماذج — السيرفر شغال وجاهز للربط بقاعدة البيانات.</p>
        <button onclick="checkHealth()">فحص حالة السيرفر وقاعدة البيانات</button>
        <div id="status" class="status"></div>
      </div>
      <script>
        async function checkHealth() {
          const el = document.getElementById('status');
          el.textContent = 'جاري الفحص...';
          try {
            const r = await fetch('/api/health');
            const data = await r.json();
            el.textContent = data.ok ? 'متصل بنجاح بقاعدة البيانات!' : ('خطأ: ' + data.error);
          } catch (e) {
            el.textContent = 'تعذر الوصول للسيرفر';
          }
        }
      </script>
    </body>
    </html>
  `);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('TEST PRODUCT BY MEGA server running on port', PORT);
});