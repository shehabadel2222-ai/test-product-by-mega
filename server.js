const express = require('express');
const { Pool } = require('pg');

const app = express();
app.use(express.json({ limit: '6mb' }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

const TEST_MODEL_FEE = 50; // 50 EGP per test model

async function initDb() {
  if (!process.env.DATABASE_URL) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      phone VARCHAR(25) UNIQUE NOT NULL,
      wallet_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_tests (
      id SERIAL PRIMARY KEY,
      phone VARCHAR(25) NOT NULL REFERENCES users(phone),
      category VARCHAR(100) NOT NULL,
      proposed_price NUMERIC(12, 2) NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'PAID_READY',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE product_tests
      ADD COLUMN IF NOT EXISTS product_name TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS test_fee NUMERIC(12, 2) DEFAULT 50,
      ADD COLUMN IF NOT EXISTS profit_per_unit NUMERIC(12, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS margin_pct NUMERIC(6, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '';
  `);
}

initDb().catch((err) => {
  console.error('DB init warning:', err.message);
});

app.get('/api/health', async (req, res) => {
  try {
    await initDb();
    await pool.query('SELECT 1');
    res.json({ ok: true, app: 'TEST PRODUCT BY MEGA', db: 'connected', testFeeEgp: TEST_MODEL_FEE });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/tests', async (req, res) => {
  try {
    await initDb();
    const { rows } = await pool.query('SELECT * FROM product_tests ORDER BY id DESC');
    res.json({ ok: true, tests: rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/tests', async (req, res) => {
  try {
    await initDb();
    const phone = String(req.body.phone || '').trim();
    const productName = String(req.body.product_name || '').trim();
    const category = String(req.body.category || 'عام').trim() || 'عام';
    const unitCost = Math.max(0, Number(req.body.unit_cost) || 0);
    const proposedPrice = Math.max(0, Number(req.body.proposed_price) || 0);
    const notes = String(req.body.notes || '').trim();

    if (!phone) {
      return res.status(400).json({ ok: false, error: 'رقم الهاتف مطلوب لربط النموذج بحساب المستخدم' });
    }
    if (!productName) {
      return res.status(400).json({ ok: false, error: 'اسم المنتج أو النموذج مطلوب' });
    }

    await pool.query(
      `INSERT INTO users (phone, wallet_balance)
       VALUES ($1, 0)
       ON CONFLICT (phone) DO NOTHING`,
      [phone]
    );

    const profitPerUnit = Number((proposedPrice - unitCost).toFixed(2));
    const marginPct = proposedPrice > 0
      ? Number((((proposedPrice - unitCost) / proposedPrice) * 100).toFixed(2))
      : 0;

    const { rows } = await pool.query(
      `INSERT INTO product_tests
        (phone, category, proposed_price, status, product_name, unit_cost, test_fee, profit_per_unit, margin_pct, notes)
       VALUES ($1, $2, $3, 'PAID_READY', $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [phone, category, proposedPrice, productName, unitCost, TEST_MODEL_FEE, profitPerUnit, marginPct, notes]
    );

    res.status(201).json({ ok: true, test: rows[0] });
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
        * { box-sizing: border-box; }
        body {
          margin: 0;
          font-family: Tahoma, Arial, sans-serif;
          background: #0f291e;
          color: #ffffff;
          min-height: 100vh;
          padding: 24px 14px;
        }
        .container { max-width: 820px; margin: 0 auto; }
        .card {
          background: #163829;
          border: 1px solid #c69c6d;
          border-radius: 14px;
          padding: 22px;
          margin-bottom: 18px;
          box-shadow: 0 12px 30px rgba(0,0,0,0.35);
        }
        .header-top {
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          border-bottom: 1px solid rgba(198, 156, 109, 0.28);
          padding-bottom: 14px;
          margin-bottom: 16px;
        }
        h1 { margin: 0 0 4px; color: #e6c29f; font-size: 22px; }
        h2 { margin: 0 0 14px; color: #e6c29f; font-size: 17px; }
        p { margin: 0; color: #d8e6df; font-size: 13px; line-height: 1.7; }
        .badge {
          background: rgba(198, 156, 109, 0.16);
          border: 1px solid #c69c6d;
          color: #f0cfa8;
          padding: 6px 12px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: bold;
        }
        .grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
          gap: 12px;
        }
        .field { margin-bottom: 12px; }
        label {
          display: block;
          font-size: 13px;
          color: #e6c29f;
          margin-bottom: 6px;
        }
        input, textarea {
          width: 100%;
          padding: 10px 12px;
          border-radius: 8px;
          border: 1px solid #3c6653;
          background: #0f291e;
          color: #ffffff;
          font-family: inherit;
          font-size: 14px;
        }
        input:focus, textarea:focus {
          outline: none;
          border-color: #c69c6d;
        }
        .preview-box {
          background: #0f291e;
          border: 1px dashed #c69c6d;
          border-radius: 10px;
          padding: 14px;
          margin: 12px 0 16px;
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
          gap: 10px;
          text-align: center;
        }
        .metric-label { font-size: 12px; color: #b7cfc3; }
        .metric-val { font-size: 17px; font-weight: bold; color: #e6c29f; margin-top: 4px; }
        button {
          background: #c69c6d;
          color: #0f291e;
          border: none;
          padding: 10px 18px;
          border-radius: 8px;
          font-weight: bold;
          cursor: pointer;
          font-size: 14px;
        }
        button:hover { background: #d9b287; }
        button.secondary {
          background: transparent;
          color: #e6c29f;
          border: 1px solid #c69c6d;
        }
        .status { margin-top: 10px; font-size: 13px; color: #9be7c4; }
        .test-item {
          background: #0f291e;
          border: 1px solid rgba(198, 156, 109, 0.35);
          border-radius: 10px;
          padding: 14px;
          margin-bottom: 10px;
        }
        .test-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
          margin-bottom: 6px;
        }
        .test-name { font-weight: bold; color: #f0cfa8; font-size: 15px; }
        .test-meta { font-size: 12px; color: #b7cfc3; }
        .test-stats {
          display: flex;
          flex-wrap: wrap;
          gap: 14px;
          font-size: 13px;
          color: #e6f2ec;
          margin-top: 8px;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="card">
          <div class="header-top">
            <div>
              <h1>TEST PRODUCT BY MEGA</h1>
              <p>منصة الاختبار الافتراضي للمنتجات والنماذج — تسعير، هوامش ربح، وحفظ مباشر في قاعدة البيانات.</p>
            </div>
            <div class="badge">رسوم النموذج الاختباري: 50 جنيه</div>
          </div>
          <button class="secondary" onclick="checkHealth()">فحص حالة السيرفر وقاعدة البيانات</button>
          <div id="healthStatus" class="status"></div>
        </div>

        <div class="card">
          <h2>إضافة نموذج اختبار وحساب التسعير والهامش</h2>
          <form id="testForm" onsubmit="saveTest(event)">
            <div class="grid">
              <div class="field">
                <label>رقم الهاتف (لربط الحساب) *</label>
                <input id="phone" type="text" required placeholder="مثال: 01012345678" />
              </div>
              <div class="field">
                <label>اسم المنتج أو النموذج *</label>
                <input id="product_name" type="text" required placeholder="مثال: ستاند شحن خشبي 3 في 1" />
              </div>
              <div class="field">
                <label>التصنيف *</label>
                <input id="category" type="text" required placeholder="مثال: إكسسوارات / ديكور / أثاث" />
              </div>
            </div>

            <div class="grid">
              <div class="field">
                <label>تكلفة الوحدة (جنيه)</label>
                <input id="unit_cost" type="number" step="0.01" min="0" value="0" oninput="updateCalc()" />
              </div>
              <div class="field">
                <label>سعر البيع المقترح (جنيه) *</label>
                <input id="proposed_price" type="number" step="0.01" min="0" required value="0" oninput="updateCalc()" />
              </div>
            </div>

            <div class="preview-box">
              <div>
                <div class="metric-label">ربح الوحدة المتوقع</div>
                <div id="calcProfit" class="metric-val">0.00 ج.م</div>
              </div>
              <div>
                <div class="metric-label">هامش الربح</div>
                <div id="calcMargin" class="metric-val">0.00%</div>
              </div>
              <div>
                <div class="metric-label">تكلفة اختبار النموذج</div>
                <div class="metric-val">50.00 ج.م</div>
              </div>
            </div>

            <div class="field">
              <label>ملاحظات أولية عن النموذج</label>
              <textarea id="notes" rows="2" placeholder="أي تفاصيل عن الخامة أو الجمهور المستهدف..."></textarea>
            </div>

            <button type="submit" id="submitBtn">حفظ النموذج في قاعدة البيانات</button>
            <div id="formStatus" class="status"></div>
          </form>
        </div>

        <div class="card">
          <h2>النماذج الاختبارية المحفوظة</h2>
          <div id="testsList"><p>جاري تحميل النماذج...</p></div>
        </div>
      </div>

      <script>
        function updateCalc() {
          const cost = parseFloat(document.getElementById('unit_cost').value) || 0;
          const price = parseFloat(document.getElementById('proposed_price').value) || 0;
          const profit = price - cost;
          const margin = price > 0 ? ((profit / price) * 100) : 0;

          document.getElementById('calcProfit').textContent = profit.toFixed(2) + ' ج.م';
          document.getElementById('calcMargin').textContent = margin.toFixed(2) + '%';
        }

        async function checkHealth() {
          const el = document.getElementById('healthStatus');
          el.textContent = 'جاري الفحص...';
          try {
            const r = await fetch('/api/health');
            const data = await r.json();
            el.textContent = data.ok ? 'متصل بنجاح بقاعدة البيانات!' : ('خطأ: ' + data.error);
          } catch (e) {
            el.textContent = 'تعذر الوصول للسيرفر';
          }
        }

        async function loadTests() {
          const listEl = document.getElementById('testsList');
          try {
            const r = await fetch('/api/tests');
            const data = await r.json();
            if (!data.ok) {
              listEl.innerHTML = '<p>تعذر تحميل النماذج: ' + data.error + '</p>';
              return;
            }
            if (!data.tests.length) {
              listEl.innerHTML = '<p>لا توجد نماذج محفوظة بعد. أضف أول نموذج بالأعلى.</p>';
              return;
            }
            listEl.innerHTML = data.tests.map(t => \`
              <div class="test-item">
                <div class="test-top">
                  <span class="test-name">\${escapeHtml(t.product_name || t.category)}</span>
                  <span class="test-meta">\${escapeHtml(t.category || 'عام')} • هاتف: \${escapeHtml(t.phone || '')} • \${escapeHtml(t.status || '')} • رسوم الاختبار: \${Number(t.test_fee || 50).toFixed(0)} ج.م</span>
                </div>
                <div class="test-stats">
                  <span>التكلفة: <strong>\${Number(t.unit_cost || 0).toFixed(2)} ج.م</strong></span>
                  <span>السعر المقترح: <strong>\${Number(t.proposed_price || 0).toFixed(2)} ج.م</strong></span>
                  <span>الربح/وحدة: <strong>\${Number(t.profit_per_unit || 0).toFixed(2)} ج.م</strong></span>
                  <span>الهامش: <strong>\${Number(t.margin_pct || 0).toFixed(2)}%</strong></span>
                </div>
                \${t.notes ? '<p style="margin-top:8px;">' + escapeHtml(t.notes) + '</p>' : ''}
              </div>
            \`).join('');
          } catch (e) {
            listEl.innerHTML = '<p>حدث خطأ أثناء جلب البيانات.</p>';
          }
        }

        async function saveTest(e) {
          e.preventDefault();
          const btn = document.getElementById('submitBtn');
          const statusEl = document.getElementById('formStatus');
          btn.disabled = true;
          statusEl.textContent = 'جاري الحفظ في Supabase...';

          const payload = {
            phone: document.getElementById('phone').value,
            product_name: document.getElementById('product_name').value,
            category: document.getElementById('category').value,
            unit_cost: document.getElementById('unit_cost').value,
            proposed_price: document.getElementById('proposed_price').value,
            notes: document.getElementById('notes').value
          };

          try {
            const r = await fetch('/api/tests', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            const data = await r.json();
            if (!data.ok) {
              statusEl.textContent = 'خطأ: ' + data.error;
            } else {
              statusEl.textContent = 'تم حفظ النموذج بنجاح!';
              document.getElementById('testForm').reset();
              updateCalc();
              await loadTests();
            }
          } catch (err) {
            statusEl.textContent = 'تعذر إرسال البيانات للسيرفر';
          } finally {
            btn.disabled = false;
          }
        }

        function escapeHtml(str) {
          return String(str).replace(/[&<>"']/g, m => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
          }[m]));
        }

        updateCalc();
        loadTests();
      </script>
    </body>
    </html>
  `);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('TEST PRODUCT BY MEGA server running on port', PORT);
});
