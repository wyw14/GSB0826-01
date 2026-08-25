const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { run, get, all } = require('../database');
const { JWT_SECRET, authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();

const SALT_ROUNDS = 10;

router.post('/register', async (req, res) => {
  try {
    const { username, password, email } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: '用户名和密码不能为空' });
    }

    if (username.length < 3) {
      return res.status(400).json({ error: '用户名至少需要3个字符' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: '密码至少需要6个字符' });
    }

    const existingUser = await get('SELECT * FROM users WHERE username = ?', [username]);
    if (existingUser) {
      return res.status(400).json({ error: '用户名已存在' });
    }

    if (email) {
      const existingEmail = await get('SELECT * FROM users WHERE email = ?', [email]);
      if (existingEmail) {
        return res.status(400).json({ error: '邮箱已被注册' });
      }
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    const users = await all('SELECT COUNT(*) as count FROM users');
    const isFirstUser = users[0].count === 0;
    const role = isFirstUser ? 'admin' : 'user';

    const result = await run(`
      INSERT INTO users (username, password, email, role)
      VALUES (?, ?, ?, ?)
    `, [username, hashedPassword, email || null, role]);

    const user = await get('SELECT id, username, email, role, created_at FROM users WHERE id = ?', [result.lastID]);

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.status(201).json({
      user,
      token
    });
  } catch (error) {
    console.error('注册失败:', error);
    res.status(500).json({ error: '注册失败' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: '用户名和密码不能为空' });
    }

    const user = await get('SELECT * FROM users WHERE username = ?', [username]);
    if (!user) {
      return res.status(404).json({ error: '该账户已不存在，可能已被管理员删除。请联系管理员或注册新账户。' });
    }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({ error: '密码错误' });
    }

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    const safeUser = {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      created_at: user.created_at
    };

    res.json({
      user: safeUser,
      token
    });
  } catch (error) {
    console.error('登录失败:', error);
    res.status(500).json({ error: '登录失败' });
  }
});

router.get('/me', authenticateToken, async (req, res) => {
  try {
    const user = await get('SELECT id, username, email, role, created_at FROM users WHERE id = ?', [req.user.id]);
    res.json(user);
  } catch (error) {
    console.error('获取用户信息失败:', error);
    res.status(500).json({ error: '获取用户信息失败' });
  }
});

router.put('/me', authenticateToken, async (req, res) => {
  try {
    const { email, password } = req.body;
    const userId = req.user.id;

    const currentUser = await get('SELECT * FROM users WHERE id = ?', [userId]);

    let hashedPassword = currentUser.password;
    if (password) {
      if (password.length < 6) {
        return res.status(400).json({ error: '密码至少需要6个字符' });
      }
      hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    }

    if (email && email !== currentUser.email) {
      const existingEmail = await get('SELECT * FROM users WHERE email = ? AND id != ?', [email, userId]);
      if (existingEmail) {
        return res.status(400).json({ error: '邮箱已被使用' });
      }
    }

    await run(`
      UPDATE users 
      SET email = ?, password = ?
      WHERE id = ?
    `, [email || currentUser.email, hashedPassword, userId]);

    const updatedUser = await get('SELECT id, username, email, role, created_at FROM users WHERE id = ?', [userId]);
    res.json(updatedUser);
  } catch (error) {
    console.error('更新用户信息失败:', error);
    res.status(500).json({ error: '更新用户信息失败' });
  }
});

router.post('/admin/create-admin', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { username, password, email } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: '用户名和密码不能为空' });
    }

    const existingUser = await get('SELECT * FROM users WHERE username = ?', [username]);
    if (existingUser) {
      return res.status(400).json({ error: '用户名已存在' });
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    const result = await run(`
      INSERT INTO users (username, password, email, role)
      VALUES (?, ?, ?, 'admin')
    `, [username, hashedPassword, email || null]);

    const user = await get('SELECT id, username, email, role, created_at FROM users WHERE id = ?', [result.lastID]);
    res.status(201).json(user);
  } catch (error) {
    console.error('创建管理员失败:', error);
    res.status(500).json({ error: '创建管理员失败' });
  }
});

module.exports = router;
