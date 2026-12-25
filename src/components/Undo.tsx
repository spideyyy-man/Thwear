import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, spacing, type, useTheme } from '../theme';
import { dataChanged, errorText } from './screen-helpers';
import { Pop } from './motion';

export const UNDO_MS = 8000;

interface Offer {
  message: string;
  undo: () => Promise<void>;
  /** Runs when the chance to undo is over: the place to delete photo files. */
  commit?: () => Promise<unknown>;
}

const Ctx = createContext<{ offer: (o: Offer) => void; flush: () => void } | null>(null);

/**
 * One "Undo" bar for the whole app. Only the newest delete can be undone.
 * shortcut: if the app is closed before the bar goes, deleted photo files stay on disk unused.
 */
export function UndoProvider({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const { bottom } = useSafeAreaInsets();
  const [shown, setShown] = useState<Offer | null>(null);
  const pending = useRef<Offer | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Make the pending delete final. */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    const current = pending.current;
    pending.current = null;
    setShown(null);
    current?.commit?.().catch((e) => console.warn('Could not remove deleted files', e));
  }, []);

  const offer = useCallback(
    (next: Offer) => {
      flush();
      pending.current = next;
      setShown(next);
      timer.current = setTimeout(flush, UNDO_MS);
      // A newly mounted live region is not always read out, and TalkBack users need longer to reach it.
      AccessibilityInfo.announceForAccessibility?.(`${next.message}. Undo available.`);
      AccessibilityInfo.getRecommendedTimeoutMillis?.(UNDO_MS)?.then((ms) => {
        if (pending.current !== next || ms <= UNDO_MS) return;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(flush, ms);
      });
    },
    [flush],
  );

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  function undo() {
    const current = pending.current;
    if (!current) return;
    if (timer.current) clearTimeout(timer.current);
    pending.current = null;
    setShown(null);
    current.undo().then(dataChanged, (e) => Alert.alert('Could not undo', errorText(e)));
  }

  const value = useMemo(() => ({ offer, flush }), [offer, flush]);
  return (
    <Ctx.Provider value={value}>
      <View style={{ flex: 1 }}>
        {children}
        {shown ? (
          <Pop key={shown.message} from={0.85} style={{ position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: bottom + 80 }}>
          <View
            accessibilityLiveRegion="polite"
            style={{
              flexDirection: 'row', alignItems: 'center', gap: spacing.md,
              backgroundColor: t.text, borderRadius: radius.md, paddingLeft: spacing.lg,
            }}
          >
            <Text style={[type.body, { color: t.bg, flex: 1 }]} numberOfLines={2}>{shown.message}</Text>
            <Pressable onPress={undo} accessibilityRole="button" hitSlop={8} style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.lg }}>
              <Text style={[type.label, { color: t.bg, fontWeight: '600' }]}>Undo</Text>
            </Pressable>
          </View>
          </Pop>
        ) : null}
      </View>
    </Ctx.Provider>
  );
}

export function useUndo() {
  const value = useContext(Ctx);
  if (!value) throw new Error('useUndo must be used within UndoProvider');
  return value;
}
