import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDatabase, { getDatabaseStatus } from '../config/db.js';
import User from '../models/User.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Parses CLI arguments (handling optional npm `--` separator) or env defaults.
 */
export const parseSeedArgs = (argv = process.argv.slice(2), env = process.env) => {
  const args = Array.isArray(argv) ? [...argv] : [];
  if (args[0] === '--') {
    args.shift();
  }

  const email = (args[0] || env.SEED_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = args[1] !== undefined ? String(args[1]) : String(env.SEED_ADMIN_PASSWORD || '');
  const name = (args[2] || env.SEED_ADMIN_NAME || 'National Disaster Authority Admin').trim();

  return { email, password, name };
};

/**
 * Creates, updates, or promotes an ADMIN user in MongoDB and verifies password hashing.
 * Never logs the raw password.
 */
export const provisionAdminAccount = async (
  { email, password, name = 'National Disaster Authority Admin' },
  UserModel = User
) => {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || 'National Disaster Authority Admin').trim();

  if (!normalizedEmail || !password) {
    throw new Error('Missing required admin email or password.');
  }
  if (String(password).length < 8) {
    throw new Error('Admin password must be at least 8 characters long for security compliance.');
  }

  let savedUser;
  let action;
  const existing = await UserModel.findOne({ email: normalizedEmail });

  if (existing) {
    action = existing.role === 'ADMIN' ? 'updated' : 'promoted';
    existing.role = 'ADMIN';
    existing.isActive = true;
    existing.password = password;
    if (cleanName) {
      existing.name = cleanName;
    }
    savedUser = await existing.save();
  } else {
    action = 'created';
    savedUser = await UserModel.create({
      name: cleanName,
      email: normalizedEmail,
      password,
      role: 'ADMIN',
      isActive: true,
    });
  }

  // Verify the persisted hash actually matches the input password before reporting success
  const persisted = await UserModel.findById(savedUser._id).select('+password');
  if (!persisted || !(await persisted.matchPassword(password))) {
    throw new Error(`Password hash verification failed after provisioning "${normalizedEmail}".`);
  }

  return {
    action,
    user: {
      id: persisted._id,
      name: persisted.name,
      email: persisted.email,
      role: persisted.role,
      isActive: persisted.isActive,
    },
  };
};

const runCli = async () => {
  const { email, password, name } = parseSeedArgs();

  console.log('=== NDIP Admin Provisioning Script ===');

  if (!email || !password) {
    console.error('[Error] Missing required admin credentials.');
    console.log('Usage:');
    console.log('  npm --prefix backend run seed:admin <email> <password> [name]');
    console.log('Or configure in backend/.env:');
    console.log('  SEED_ADMIN_EMAIL=admin@ndip.gov');
    console.log('  SEED_ADMIN_PASSWORD=your_secure_password');
    process.exit(1);
  }

  if (password.length < 8) {
    console.error('[Error] Admin password must be at least 8 characters long for security compliance.');
    process.exit(1);
  }

  console.log('[Database] Attempting connection to MongoDB Atlas...');
  const connected = await connectDatabase();
  const dbStatus = getDatabaseStatus();

  if (!connected || !dbStatus.isConnected) {
    console.error('[Database Error] Could not establish connection to MongoDB Atlas.');
    console.error('Admin provisioning requires a live, accessible database.');
    process.exit(1);
  }

  console.log(`[Database] Connected database: ${dbStatus.name || 'default'}`);

  try {
    const result = await provisionAdminAccount({ email, password, name });
    console.log(`[Seed Success] ADMIN account ${result.action} and password hash verified.`);
    console.log(`  ID:     ${result.user.id}`);
    console.log(`  Name:   ${result.user.name}`);
    console.log(`  Email:  ${result.user.email}`);
    console.log(`  Role:   ${result.user.role}`);
    console.log(`  Active: ${result.user.isActive}`);
  } catch (error) {
    console.error(`[Seed Error] Failed to provision admin: ${error.message}`);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log('[Database] Disconnected cleanly.');
  }

  process.exit(0);
};

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli();
}
