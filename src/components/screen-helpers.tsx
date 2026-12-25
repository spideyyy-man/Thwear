/** Shared screen behaviour: focus loading with a visible error, safe actions, unsaved-change guard. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import { useFocusEffect, useNavigation, usePreventRemove } from 'expo-router';
import { Button, EmptyState } from './ui';

const listeners = new Set<() => void>();
/** Tell the visible screen that stored data changed behind its back (undo). */
export const dataChanged = () => listeners.forEach((l) => l());

export const errorText = (e: unknown) => {
  const text = e instanceof Error ? e.message : String(e);
  // What Android and SQLite each say when storage runs out.
  return /ENOSPC|no space left|disk is full/i.test(text) ? 'Your phone is full. Free some space and try again.' : text;
};

/** Re-runs `fetcher` on focus and when it changes. `fetcher` must be wrapped in useCallback. */
export function useLoad<T>(fetcher: () => Promise<T>, { onResume = true } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Only the newest request may write state, so a slow older query cannot overwrite a newer one.
  const latest = useRef(0);

  const reload = useCallback(() => {
    const ticket = ++latest.current;
    fetcher().then(
      (value) => {
        if (ticket !== latest.current) return;
        setData(() => value);
        setError(null);
      },
      (e) => {
        if (ticket === latest.current) setError(errorText(e));
      },
    );
  }, [fetcher]);

  useFocusEffect(
    useCallback(() => {
      reload();
      listeners.add(reload);
      // Coming back to the app may mean a new day, or changes made elsewhere.
      const resumed = onResume ? AppState?.addEventListener('change', (s) => s === 'active' && reload()) : undefined;
      return () => {
        resumed?.remove();
        listeners.delete(reload);
        latest.current++;
      };
    }, [reload, onResume]),
  );

  return { data, error, reload };
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon="alert-circle-outline"
      title="Couldn’t load this"
      message={message}
      action={<Button title="Try again" onPress={onRetry} />}
    />
  );
}

/** Runs one action at a time (repeat taps are ignored) and reports failures. */
export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action: () => Promise<unknown>, failure = 'That didn’t work') => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      Alert.alert(failure, errorText(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, run };
}

export function confirmDestructive(title: string, message: string, label: string, onConfirm: () => void, onCancel?: () => void) {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel', onPress: onCancel },
    { text: label, style: 'destructive', onPress: onConfirm },
  ]);
}

/** Android stops asking after two refusals, so offer the only way left to allow the camera. */
export function cameraDenied() {
  Alert.alert('Camera is off', 'Allow the camera for thwear in Settings to take photos.', [
    { text: 'Not now', style: 'cancel' },
    { text: 'Open settings', onPress: () => void Linking.openSettings() },
  ]);
}

/** For a Cancel button: drop an edit at once if nothing changed, otherwise ask first. */
export function cancelEdit(dirty: boolean, discard: () => void) {
  if (dirty) confirmDestructive('Discard changes?', 'Your edits have not been saved.', 'Discard', discard);
  else discard();
}

/** Asks before leaving with unsaved edits. Call `allowLeave()` just before navigating after a save. */
export function useUnsavedGuard(dirty: boolean) {
  const navigation = useNavigation();
  const saved = useRef(false);
  // A screen that stays open after a save must guard the next edit again.
  useEffect(() => {
    if (!dirty) saved.current = false;
  }, [dirty]);
  usePreventRemove(dirty, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    confirmDestructive('Discard changes?', 'Your edits have not been saved.', 'Discard', () => navigation.dispatch(data.action));
  });
  return useCallback(() => {
    saved.current = true;
  }, []);
}
