import { useEffect, useState, useRef } from 'react';

interface SmartRefreshConfig {
  baseInterval: number;
  idleInterval: number;
  idleThreshold: number;
}

export function useSmartRefresh(config: SmartRefreshConfig) {
  const [isIdle, setIsIdle] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const lastActivityRef = useRef(Date.now());
  const idleTimerRef = useRef<number>();

  // Track user activity
  useEffect(() => {
    const updateActivity = () => {
      lastActivityRef.current = Date.now();
      if (isIdle) {
        setIsIdle(false);
      }
    };

    const events = ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart', 'click'];
    
    events.forEach(event => {
      document.addEventListener(event, updateActivity, { passive: true });
    });

    return () => {
      events.forEach(event => {
        document.removeEventListener(event, updateActivity);
      });
    };
  }, [isIdle]);

  // Track page visibility
  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsVisible(!document.hidden);
      if (!document.hidden) {
        // Reset activity when tab becomes visible
        lastActivityRef.current = Date.now();
        setIsIdle(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // Check for idle state
  useEffect(() => {
    const checkIdle = () => {
      const timeSinceActivity = Date.now() - lastActivityRef.current;
      if (timeSinceActivity > config.idleThreshold && !isIdle) {
        setIsIdle(true);
      }
    };

    idleTimerRef.current = window.setInterval(checkIdle, 5000); // Check every 5 seconds

    return () => {
      if (idleTimerRef.current) {
        clearInterval(idleTimerRef.current);
      }
    };
  }, [config.idleThreshold, isIdle]);

  // Calculate effective refresh interval
  const getRefreshInterval = () => {
    // Don't refresh when tab is not visible
    if (!isVisible) {
      return false;
    }
    
    // Use idle interval when user is inactive
    if (isIdle) {
      return config.idleInterval;
    }
    
    // Use base interval for active users
    return config.baseInterval;
  };

  return {
    refetchInterval: getRefreshInterval(),
    refetchIntervalInBackground: false,
    isIdle,
    isVisible
  };
}