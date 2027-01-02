"use client";

import { useEffect } from 'react';

export default function SWRegister() {
  useEffect(() => {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      let reloaded = false;
      const onControllerChange = () => {
        if (reloaded) return;
        const key = 'algotrade_sw_reloaded_v8';
        if (sessionStorage.getItem(key) === '1') return;
        sessionStorage.setItem(key, '1');
        reloaded = true;
        window.location.reload();
      };

      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(
          (registration) => {
            registration.update().catch(() => {});
          },
          (err) => {
            console.warn('PWA ServiceWorker registration failed: ', err);
          }
        );
      });

      return () => {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      };
    }
  }, []);

  return null;
}
