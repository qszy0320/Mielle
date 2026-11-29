import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let swRegistered = false;
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

function notifyInstallListeners() {
  installListeners.forEach((fn) => fn());
}

export function initPwaListeners(): void {
  if (typeof window === 'undefined') return;
  if (!(window as unknown as Record<string, unknown>).__miellePwaListenersAttached) {
    (window as unknown as Record<string, unknown>).__miellePwaListenersAttached = true;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e as BeforeInstallPromptEvent;
      notifyInstallListeners();
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      notifyInstallListeners();
    });
  }
}

export function registerPwaSw(): void {
  if (swRegistered || typeof window === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  swRegistered = true;
  initPwaListeners();
  try {
    registerSW({
      immediate: true,
      onRegisteredSW() {
        // SW ready
      },
      onRegisterError() {
        // Ignore registration errors in restricted iframe/sandboxed environments
      },
    });
  } catch {
    // Fallback if virtual:pwa-register fails in unsupported context
  }
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iP(hone|ad|od)/i.test(ua) && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
}

export function usePWAInstall() {
  const [canInstall, setCanInstall] = useState(Boolean(deferredInstallPrompt));
  const [isInstalled, setIsInstalled] = useState(isStandalonePwa());

  useEffect(() => {
    initPwaListeners();
    const sync = () => {
      setCanInstall(Boolean(deferredInstallPrompt));
      setIsInstalled(isStandalonePwa());
    };
    installListeners.add(sync);

    const mq = window.matchMedia('(display-mode: standalone)');
    const onMq = () => setIsInstalled(isStandalonePwa());
    mq.addEventListener?.('change', onMq);

    return () => {
      installListeners.delete(sync);
      mq.removeEventListener?.('change', onMq);
    };
  }, []);

  const promptInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredInstallPrompt) return 'unavailable';
    await deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      deferredInstallPrompt = null;
      notifyInstallListeners();
    }
    return outcome;
  };

  return {
    canInstall,
    isInstalled,
    isIos: isIosSafari(),
    promptInstall,
  };
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export interface GenerationNotificationPayload {
  bookId: string;
  chapterId?: string;
  title: string;
  body: string;
  tag: string;
  onClickFallback?: () => void;
}

export async function sendGenerationNotification(
  payload: GenerationNotificationPayload
): Promise<'shown' | 'denied' | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission !== 'granted') {
    return 'denied';
  }

  const options: NotificationOptions = {
    body: payload.body,
    tag: payload.tag,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: {
      bookId: payload.bookId,
      chapterId: payload.chapterId || '',
    },
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(payload.title, options);
        return 'shown';
      }
    }
  } catch {
    // Fall back to window.Notification
  }

  try {
    const n = new Notification(payload.title, options);
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      n.close();
      payload.onClickFallback?.();
    };
    return 'shown';
  } catch {
    return 'unsupported';
  }
}
