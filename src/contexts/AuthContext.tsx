"use client";
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { mutate as swrMutate } from 'swr';
import { isExemptFromSchoolAuth } from '@/lib/routes/auth-scope';

// ============================================
// TYPE DEFINITIONS
// ============================================

interface Role {
  id: number;
  name: string;
  slug: string;
  isSuperAdmin: boolean;
}

interface School {
  id: number;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  schoolType?: string;
  logoUrl?: string;
  currency?: string;
  setupComplete: boolean;
}

interface User {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  phone?: string;
  avatarUrl?: string;
  schoolId: number | null;
  schoolName: string | null;
  school?: School | null;
  setupComplete: boolean;
  roles: Role[] | string[];
  permissions: string[];
  isSuperAdmin: boolean;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  setupComplete: boolean;
  /** True only in local-sqlite mode — the Offline Workspace's five
   *  "offline"-suffixed pages are the only ones with working data; every other page (Dashboard,
   *  Students List, Academics, Attendance, ...) loads its shell fine but its
   *  data never arrives, since those routes are online-only. Consumers (the
   *  Sidebar, MobileDrawer) use this to stop OFFERING links that silently
   *  don't work, rather than relying on a user discovering that by clicking
   *  into a blank page with no error. */
  isOfflineMode: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string; setupComplete?: boolean; expired?: boolean }>;
  logout: () => Promise<void>;
  signup: (data: SignupData) => Promise<{ success: boolean; error?: string; pendingApproval?: boolean; redirectTo?: string }>;
  refreshUser: () => Promise<void>;
  hasPermission: (permission: string) => boolean;
  hasRole: (roleSlug: string) => boolean;
}

interface SignupData {
  firstName: string;
  lastName?: string;
  email: string;
  password: string;
  confirmPassword: string;
  schoolName?: string;
  schoolId?: number;
  phone?: string;
}

// ============================================
// CONTEXT
// ============================================

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

// ============================================
// PROVIDER
// ============================================

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [setupComplete, setSetupComplete] = useState(true);
  // Phase 7 sub-efforts 21/22 originally sent local-sqlite logins straight
  // to /students/offline, back when that was the only part of the app with
  // a working offline data layer. Sub-effort 27 corrected course — every
  // mode shows the SAME nav and routes, with OfflineUnavailableNotice
  // (src/app/layout.tsx) covering any page whose backing routes aren't
  // branched yet — but this redirect was never updated to match, so a
  // local-sqlite login still landed on /students/offline instead of the
  // real dashboard every other mode gets. isOfflineMode itself stays (it's
  // what layout.tsx uses to decide whether to show that notice); only the
  // post-login destination special-casing was wrong.
  const postLoginDestination = '/dashboard';
  const [isOfflineMode, setIsOfflineMode] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    let cancelled = false;
    const refreshMode = async () => {
      try {
        const response = await fetch('/api/db-mode', { cache: 'no-store' });
        const info: { mode?: string } | null = response.ok ? await response.json() : null;
        if (!cancelled && info?.mode) setIsOfflineMode(info.mode === 'local-sqlite');
      } catch { /* keep the last known mode while the server is unavailable */ }
    };
    void refreshMode();
    const timer = window.setInterval(() => { if (!document.hidden) void refreshMode(); }, 30_000);
    window.addEventListener('focus', refreshMode);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshMode);
    };
  }, []);

  // ========================================
  // CHECK AUTHENTICATION
  // ========================================
  
  const checkAuth = useCallback(async () => {
    try {
      const response = await fetch('/api/auth/me', {
        credentials: 'include',
        headers: {
          'Cache-Control': 'no-cache',
        },
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success && data.user) {
          setUser(data.user);
          setSetupComplete(data.setupComplete ?? true);
          return data.user;
        }
      }
      
      // Clear user on auth failure
      setUser(null);
      setSetupComplete(true);
      return null;
    } catch (error) {
      console.error('Auth check error:', error);
      setUser(null);
      setSetupComplete(true);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Check auth on mount
  useEffect(() => {
    const publicAuthRoute = pathname === '/login' || pathname === '/auth/login' ||
      pathname === '/signup' || pathname === '/auth/signup';
    if (publicAuthRoute) {
      setUser(null);
      setSetupComplete(true);
      setIsLoading(false);
      return;
    }
    checkAuth();
  }, [checkAuth, pathname]);

  // ========================================
  // CLIENT-SIDE ROUTE PROTECTION
  // ========================================
  
  useEffect(() => {
    // Skip route protection during initial load
    if (isLoading) return;

    // Routes that must NOT be redirected to the SCHOOL login.
    //
    // This deliberately reads from the shared list in src/lib/routes/auth-scope.ts
    // rather than keeping its own copy. It used to keep its own copy, and that
    // copy was missing /control, /portal and /parent — so visiting the Control
    // Center or the parent portal without a school session bounced the user to
    // the staff login before they could sign in to their OWN auth domain.
    // The Control Center was only reachable if you were already signed in to a
    // school account, which inverts the isolation the design depends on.
    //
    // Add new exemptions to auth-scope.ts, never here.
    const isExempt = isExemptFromSchoolAuth(pathname);

    // Check if it's a static asset
    const isStaticAsset = pathname.startsWith('/_next') ||
                         pathname.startsWith('/static') ||
                         pathname.includes('.');

    // If user is not authenticated and trying to access protected route
    if (!user && !isExempt && !isStaticAsset) {
      console.log('🔒 Route protection: Redirecting to login from', pathname);
      router.push('/auth/login');
    }

    // If user is authenticated and trying to access login/signup, redirect to dashboard
    if (user && (pathname === '/login' || pathname === '/auth/login' || pathname === '/signup' || pathname === '/auth/signup')) {
      console.log('✅ Already authenticated: Redirecting to', postLoginDestination);
      router.push(postLoginDestination);
    }
  }, [user, isLoading, pathname, router, postLoginDestination]);

  // ========================================
  // LOGIN
  // ========================================
  
  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string; setupComplete?: boolean; expired?: boolean }> => {
    try {
      setIsLoading(true);
      
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password })
      });

      const data = await response.json();

      // Signed in, but the subscription has run out: the login screen offers renewal before going further.
      if (data.success && data.subscriptionState === 'expired') return { success: true, expired: true };

      if (data.success) {
        setUser(data.user);
        setSetupComplete(data.setupComplete ?? true);
        
        // Invalidate school-config cache so the new user's school data loads fresh
        await swrMutate('/api/school-config', undefined, { revalidate: true });
        
        // Redirect based on setup status
        if (!data.setupComplete) {
          router.push('/settings/school-setup');
        } else {
          router.push(postLoginDestination);
        }
        
        return { success: true, setupComplete: data.setupComplete };
      }

      return { 
        success: false, 
        error: data.error?.message || data.error || 'Login failed'
      };
    } catch (error) {
      console.error('Login error:', error);
      return { success: false, error: 'Network error occurred. Please try again.' };
    } finally {
      setIsLoading(false);
    }
  };

  // ========================================
  // SIGNUP
  // ========================================
  
  const signup = async (signupData: SignupData): Promise<{ success: boolean; error?: string; pendingApproval?: boolean; redirectTo?: string }> => {
    try {
      setIsLoading(true);
      
      const response = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(signupData)
      });

      const data = await response.json();

      if (data.success) {
        // If user was auto-logged in (first user creating school)
        if (data.user) {
          setUser(data.user);
          setSetupComplete(data.setupComplete ?? false);
          
          // Redirect to school setup
          if (data.redirectTo) {
            router.push(data.redirectTo);
          } else if (!data.setupComplete) {
            router.push('/settings/school-setup');
          } else {
            router.push('/dashboard');
          }
        }
        
        return { 
          success: true, 
          pendingApproval: data.pendingApproval,
          redirectTo: data.redirectTo
        };
      }

      return { 
        success: false, 
        error: data.error?.message || data.error || 'Signup failed'
      };
    } catch (error) {
      console.error('Signup error:', error);
      return { success: false, error: 'Network error occurred. Please try again.' };
    } finally {
      setIsLoading(false);
    }
  };

  // ========================================
  // LOGOUT
  // ========================================
  
  const logout = async () => {
    try {
      // Clear user state immediately for instant UI update
      setUser(null);
      setSetupComplete(true);

      // Invalidate school-config SWR cache so next login loads fresh school data
      await swrMutate('/api/school-config', undefined, { revalidate: false });

      // Call logout API to invalidate session
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include'
      });

      // Redirect to login
      router.push('/auth/login');
    } catch (error) {
      console.error('Logout error:', error);
      // Even if API fails, still clear state and redirect
      setUser(null);
      setSetupComplete(true);
      router.push('/auth/login');
    }
  };

  // ========================================
  // REFRESH USER
  // ========================================
  
  const refreshUser = async () => {
    await checkAuth();
  };

  // ========================================
  // PERMISSION HELPERS
  // ========================================
  
  const hasPermission = useCallback((permission: string): boolean => {
    if (!user) return false;
    
    // Super admin has all permissions
    if (user.isSuperAdmin || user.permissions.includes('*')) {
      return true;
    }
    
    return user.permissions.includes(permission);
  }, [user]);

  const hasRole = useCallback((roleSlug: string): boolean => {
    if (!user || !user.roles) return false;
    
    return user.roles.some((role) => {
      if (typeof role === 'string') {
        return role === roleSlug;
      }
      return role.slug === roleSlug;
    });
  }, [user]);

  // ========================================
  // RENDER
  // ========================================

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
        setupComplete,
        isOfflineMode,
        login,
        logout,
        signup,
        refreshUser,
        hasPermission,
        hasRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
