// src/app/login/page.tsx
// User login page

'use client';

import React, { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import Link from 'next/link';
import SystemThemeWrapper from '@/components/auth/SystemThemeWrapper';
import LoginShell, { LoginDecor, useLoginDesign, useLoginGreeting } from '@/components/auth/LoginShell';
import DbModeBadge from '@/components/db/DbModeBadge';
import { BrandBadge } from '@/components/brand/Logo';
import { ExpiredSignIn } from '@/components/subscription/ExpiredSignIn';

export default function LoginPage() {
  const { login } = useAuth();
  const design = useLoginDesign();
  const hello = useLoginGreeting();
  const [isLoading, setIsLoading] = useState(false);
  const [connectionSelected, setConnectionSelected] = useState(false);
  const [expired, setExpired] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    email: '',
    password: '',
  });
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  // This runs only after hydration: fields and the connection selector can
  // receive input. Electron records it as the genuine login-ready milestone.
  useEffect(() => {
    const bridge = (window as Window & { draisStartup?: { mark: (stage: string, detail?: Record<string, number>) => void } }).draisStartup;
    bridge?.mark('login-interactive', { navigation_ms: Math.round(performance.now()) });
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (loginError) setLoginError(null);
    // Clear validation error
    if (validationErrors[name]) {
      setValidationErrors((prev) => {
        const newErrors = { ...prev };
        delete newErrors[name];
        return newErrors;
      });
    }
  };

  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};

    if (!formData.email.trim()) {
      errors.email = 'Email is required';
    }
    if (!formData.password) {
      errors.password = 'Password is required';
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);

    if (!connectionSelected || !validateForm()) {
      return;
    }

    setIsLoading(true);

    try {
      const result = await login(formData.email, formData.password);
      if (result.expired) { setExpired(true); return; }
      if (!result.success) {
        setLoginError(result.error || 'Login failed. Please check your credentials.');
      }
      // Navigation handled by AuthContext on success
    } catch (err) {
      console.error('Login error:', err);
      setLoginError('An unexpected error occurred. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  if (expired) {
    return (
      <SystemThemeWrapper>
        <div className="min-h-screen bg-gray-50 dark:bg-gray-900 px-4 py-8"><div className="max-w-xl mx-auto"><ExpiredSignIn /></div></div>
      </SystemThemeWrapper>
    );
  }

  const card = (
        <div data-login-card className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 border border-gray-200 dark:border-gray-700">
          {/* Error Alert */}
          {loginError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg">
              <p className="text-red-800 text-sm font-medium">{loginError}</p>
            </div>
          )}

          <div data-login-title className="mb-6">
            <h3 className="text-balance text-2xl font-bold text-gray-900 dark:text-white">{hello?.title ?? 'Welcome Back'}</h3>
            {hello?.text && <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{hello.text}</p>}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email */}
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Email Address
              </label>
              <input
                type="email"
                name="email"
                value={formData.email}
                onChange={handleChange}
                className={`w-full px-4 py-2.5 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition bg-white dark:bg-gray-700 text-gray-900 dark:text-white ${
                  validationErrors.email
                    ? 'border-red-300 dark:border-red-500 bg-red-50 dark:bg-red-900/20'
                    : 'border-gray-300 dark:border-gray-600'
                }`}
                placeholder="admin@school.com"
                autoComplete="email"
              />
              {validationErrors.email && (
                <p className="text-red-500 text-xs mt-1">{validationErrors.email}</p>
              )}
            </div>

            {/* Password */}
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 font-medium"
                >
                  Forgot?
                </Link>
              </div>
              <input
                type="password"
                name="password"
                value={formData.password}
                onChange={handleChange}
                className={`w-full px-4 py-2.5 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition bg-white dark:bg-gray-700 text-gray-900 dark:text-white ${
                  validationErrors.password
                    ? 'border-red-300 dark:border-red-500 bg-red-50 dark:bg-red-900/20'
                    : 'border-gray-300 dark:border-gray-600'
                }`}
                placeholder="Enter your password"
                autoComplete="current-password"
              />
              {validationErrors.password && (
                <p className="text-red-500 dark:text-red-400 text-xs mt-1">{validationErrors.password}</p>
              )}
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isLoading || !connectionSelected}
              className="w-full px-4 py-3 bg-indigo-600 dark:bg-indigo-500 text-white font-semibold rounded-lg 
                         hover:bg-indigo-700 dark:hover:bg-indigo-600 disabled:opacity-50 disabled:cursor-not-allowed
                         transition duration-200 mt-6 shadow-sm"
            >
              {isLoading ? 'Signing in...' : connectionSelected ? 'Sign In' : 'Choose a connection first'}
            </button>
          </form>

          {/* DB connection mode (online cloud / local server) + health */}
          <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-700">
            <DbModeBadge variant="login" onSelected={() => setConnectionSelected(true)} />
          </div>

          {/* Signup Link */}
          <div className="mt-6 text-center">
            <p className="text-gray-600 dark:text-gray-400 text-sm">
              Don't have an account?{' '}
              <Link href="/signup" className="text-indigo-600 dark:text-indigo-400 font-medium hover:text-indigo-700 dark:hover:text-indigo-300">
                Create account
              </Link>
            </p>
            <Link href="/download" className="mt-3 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300">
              Get DRAIS for Windows, Linux or Android
            </Link>
          </div>
        </div>
  );
  const demoNote = (
        <div className="mt-8 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4">
          <p className="text-blue-900 dark:text-blue-100 text-sm">
            <strong>Demo:</strong> Use any registered school admin account to login
          </p>
        </div>
  );

  if (design) return <LoginShell design={design} page="login" note={design.note && demoNote}>{card}</LoginShell>;

  return (
    <SystemThemeWrapper>
    <div className="relative min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center px-4 py-12 sm:px-6 lg:px-8 transition-colors">
      <LoginDecor kind={hello?.decor ?? null} />
      <div className="relative w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="flex items-center justify-center mb-4">
            <BrandBadge size={56} className="!rounded-xl shadow-lg" />
          </div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">DRAIS</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">School Attendance Management System</p>
        </div>

        {card}
        {demoNote}
      </div>
    </div>
    </SystemThemeWrapper>
  );
}
