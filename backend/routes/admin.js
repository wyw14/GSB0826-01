const express = require('express');
const bcrypt = require('bcryptjs');
const { run, get, all } = require('../database');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();

const SALT_ROUNDS = 10;

router.use(authenticateToken, requireAdmin);

router.get('/users', async (req, res) => {
  try {
    const users = await all(`
      SELECT id, username, email, role, created_at 
      FROM users 
      ORDER BY id ASC
    `);
    res.json(users);
  } catch (error) {
    console.error('获取用户列表失败:', error);
    res.status(500).json({ error: '获取用户列表失败' });
  }
});

router.get('/users/:id', async (req, res) => {
  try {
    const user = await get(`
      SELECT id, username, email, role, created_at 
      FROM users 
      WHERE id = ?
    `, [req.params.id]);

    if (!user) {
      return res.status(404).json({ error: '用户不存在' });
    }

    res.json(user);
  } catch (error) {
    console.error('获取用户信息失败:', error);
    res.status(500).json({ error: '获取用户信息失败' });
  }
});

router.post('/users', async (req, res) => {
  try {
    const { username, password, email, role } = req.body;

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
    const userRole = role || 'user';

    const result = await run(`
      INSERT INTO users (username, password, email, role)
      VALUES (?, ?, ?, ?)
    `, [username, hashedPassword, email || null, userRole]);

    const user = await get('SELECT id, username, email, role, created_at FROM users WHERE id = ?', [result.lastID]);
    res.status(201).json(user);
  } catch (error) {
    console.error('创建用户失败:', error);
    res.status(500).json({ error: '创建用户失败' });
  }
});

router.put('/users/:id', async (req, res) => {
  try {
    const { username, password, email, role } = req.body;
    const userId = parseInt(req.params.id);

    if (req.user.id === userId) {
      return res.status(400).json({ error: '请在个人设置中修改自己的信息' });
    }

    const existingUser = await get('SELECT * FROM users WHERE id = ?', [userId]);
    if (!existingUser) {
      return res.status(404).json({ error: '用户不存在' });
    }

    if (username && username !== existingUser.username) {
      const duplicateUser = await get('SELECT * FROM users WHERE username = ? AND id != ?', [username, userId]);
      if (duplicateUser) {
        return res.status(400).json({ error: '用户名已存在' });
      }
    }

    if (email && email !== existingUser.email) {
      const duplicateEmail = await get('SELECT * FROM users WHERE email = ? AND id != ?', [email, userId]);
      if (duplicateEmail) {
        return res.status(400).json({ error: '邮箱已被使用' });
      }
    }

    let hashedPassword = existingUser.password;
    if (password) {
      if (password.length < 6) {
        return res.status(400).json({ error: '密码至少需要6个字符' });
      }
      hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    }

    await run(`
      UPDATE users 
      SET username = ?, password = ?, email = ?, role = ?
      WHERE id = ?
    `, [
      username || existingUser.username,
      hashedPassword,
      email !== undefined ? email : existingUser.email,
      role || existingUser.role,
      userId
    ]);

    const updatedUser = await get('SELECT id, username, email, role, created_at FROM users WHERE id = ?', [userId]);
    res.json(updatedUser);
  } catch (error) {
    console.error('更新用户失败:', error);
    res.status(500).json({ error: '更新用户失败' });
  }
});

router.delete('/users/:id', async (req, res) => {
  try {
    const userId = parseInt(req.params.id);

    if (req.user.id === userId) {
      return res.status(400).json({ error: '不能删除自己的账户' });
    }

    const user = await get('SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) {
      return res.status(404).json({ error: '用户不存在' });
    }

    await run('DELETE FROM users WHERE id = ?', [userId]);
    res.json({ success: true, message: '用户已删除' });
  } catch (error) {
    console.error('删除用户失败:', error);
    res.status(500).json({ error: '删除用户失败' });
  }
});

router.get('/stats', async (req, res) => {
  try {
    const userStats = await get(`
      SELECT 
        COUNT(*) as total_users,
        SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) as admin_count,
        SUM(CASE WHEN role = 'user' THEN 1 ELSE 0 END) as user_count
      FROM users
    `);

    const deviceStats = await get(`
      SELECT COUNT(*) as total_devices FROM devices
    `);

    res.json({
      users: userStats,
      devices: deviceStats
    });
  } catch (error) {
    console.error('获取统计信息失败:', error);
    res.status(500).json({ error: '获取统计信息失败' });
  }
});

module.exports = router;
