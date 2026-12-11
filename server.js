const express = require('express');
const path = require('path');
const { Pool } = require('pg');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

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
      ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS image_data TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS image_score INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS image_review TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS ad_budget NUMERIC(12, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS est_reach INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS est_orders INTEGER DEFAULT 0;
  `);
}

initDb().catch((err) => {
  console.error('DB init warning:', err.message);
});

function evaluateProduct({ hasImage, unitCost, proposedPrice, marginPct, adBudget, category, notes }) {
  let score = 55;
  const strengths = [];
  const weaknesses = [];

  if (hasImage) {
    score += 20;
    strengths.push('تم إرفاق صورة للمنتج مما يعزز جاهزية الاختبار البصري');
  } else {
    weaknesses.push('لم يتم إرفاق صورة للمنتج بعد؛ وجود صورة واضحة يرفع جودة التقييم');
  }

  if (marginPct >= 40) {
    score += 15;
    strengths.push(`هامش ربح جيد (${marginPct.toFixed(1)}%) يتحمل مصاريف التسويق والاختبار`);
  } else if (marginPct > 0) {
    score += 5;
    weaknesses.push(`هامش الربح (${marginPct.toFixed(1)}%) متوسط؛ راجع التكلفة أو السعر لرفع الأمان`);
  } else {
    weaknesses.push('لا يوجد هامش ربح إيجابي بالسعر والتكلفة الحاليين');
  }

  if (proposedPrice > 0 && unitCost >= 0) {
    strengths.push(`تسعير محدد بوضوح عند ${proposedPrice.toFixed(2)} ج.م`);
  }

  if (!notes || notes.trim().length < 5) {
    weaknesses.push('إضافة وصف مختصر للخامة والجمهور المستهدف تحسّن دقة المحاكاة');
  } else {
    score += 5;
    strengths.push('تتوفر ملاحظات وصفية مساعدة لتحديد زاوية العرض');
  }

  score = Math.max(10, Math.min(98, score));

  const budget = Math.max(0, Number(adBudget) || 0);
  const effectiveBudget = budget > 0 ? budget : 500;
  const cpm = 45;
  const estReach = Math.round((effectiveBudget / cpm) * 1000);
  const priceFactor = proposedPrice > 5000 ? 0.65 : proposedPrice > 1500 ? 0.85 : 1.0;
  const marginFactor = marginPct >= 35 ? 1.15 : marginPct >= 15 ? 1.0 : 0.7;
  const estOrders = Math.max(0, Math.round((effectiveBudget / 140) * priceFactor * marginFactor));

  const reviewText =
    `التقييم البصري: ${score}/100 | ` +
    `نقاط القوة: ${strengths.length ? strengths.join('، ') : 'بيانات أولية'} | ` +
    `نقاط التحسين: ${weaknesses.length ? weaknesses.join('، ') : 'لا توجد ملاحظات سلبية بارزة'}`;

  return { score, reviewText, estReach, estOrders };
}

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
    const adBudget = Math.max(0, Number(req.body.ad_budget) || 0);
    const notes = String(req.body.notes || '').trim();
    const imageData = typeof req.body.image_data === 'string' ? req.body.image_data : '';

    if (imageData && imageData.length > 4500000) {
      return res.status(400).json({ ok: false, error: 'حجم الصورة كبير جداً، اختر صورة أصغر (أقل من ~3 ميجابايت)' });
    }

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

    const evalResult = evaluateProduct({
      hasImage: Boolean(imageData),
      unitCost,
      proposedPrice,
      marginPct,
      adBudget,
      category,
      notes
    });

    const { rows } = await pool.query(
      `INSERT INTO product_tests
        (phone, category, proposed_price, status, product_name, unit_cost, test_fee, profit_per_unit, margin_pct, notes, image_data, image_score, image_review, ad_budget, est_reach, est_orders)
       VALUES ($1, $2, $3, 'PAID_READY', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [
        phone,
        category,
        proposedPrice,
        productName,
        unitCost,
        TEST_MODEL_FEE,
        profitPerUnit,
        marginPct,
        notes,
        imageData,
        evalResult.score,
        evalResult.reviewText,
        adBudget,
        evalResult.estReach,
        evalResult.estOrders
      ]
    );

    res.status(201).json({ ok: true, test: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('TEST PRODUCT BY MEGA server running on port', PORT);
});
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('TEST PRODUCT BY MEGA server running on port', PORT);
});
