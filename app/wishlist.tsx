import React, { useCallback, useState } from 'react';
import { Alert, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Card, Field, LoadingView, Screen, SectionHeader, TextField } from '../src/components/ui';
import { ClassPicker } from '../src/components/ClassPicker';
import { ColorPicker } from '../src/components/ColorPicker';
import { LoadError, confirmDestructive, useAction, useLoad, useUnsavedGuard } from '../src/components/screen-helpers';
import { spacing, useTheme } from '../src/theme';
import { newId, nowIso } from '../src/services/ids';
import { garmentLabel } from '../src/features/garments/display';
import { PRICE_HELP, formatMoney, isValidCurrencyText, normalizeCurrency, parsePriceToCents } from '../src/features/garments/money';
import { classById, prettyName } from '../src/taxonomy/taxonomy';

const EMPTY = { name: '', color: '', price: '', currency: '', note: '' };

export default function WishlistScreen() {
  const t = useTheme();
  const router = useRouter();
  const { wishlist, garments, prefs } = useDb();
  const [form, setForm] = useState(EMPTY);
  const [classId, setClassId] = useState<number | null>(null);
  const { busy, run } = useAction();
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  const fetcher = useCallback(async () => {
    const [wishes, currency] = await Promise.all([wishlist.list(), prefs.get('last_currency')]);
    const owned = await Promise.all(wishes.map((w) => (w.class_id && w.color ? garments.similar(w.class_id, w.color) : Promise.resolve([]))));
    return { wishes: wishes.map((w, i) => ({ ...w, owned: owned[i]! })), currency };
  }, [wishlist, garments, prefs]);
  const { data, error, reload } = useLoad(fetcher);
  useUnsavedGuard(classId != null || Object.values(form).some((v) => v.trim()));

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  function add() {
    const currency = normalizeCurrency(form.currency) ?? data!.currency;
    const cents = parsePriceToCents(form.price, currency);
    if (!form.name.trim()) return Alert.alert('Almost there', 'Give it a name.');
    if (cents === 'invalid') return Alert.alert('Check the price', PRICE_HELP);
    if (!isValidCurrencyText(form.currency)) return Alert.alert('Check the currency', 'Use a three-letter code such as USD.');
    void run(async () => {
      await wishlist.add({
        id: newId(),
        name: form.name,
        class_id: classId,
        color: form.color,
        price_cents: cents,
        currency: cents == null ? null : currency,
        note: form.note,
        created_at: nowIso(),
      });
      setForm(EMPTY);
      setClassId(null);
      reload();
    }, 'Could not add it');
  }

  const remove = (id: string, name: string) =>
    confirmDestructive('Remove wish', `Remove “${name}” from your wishlist?`, 'Remove', () =>
      void run(async () => {
        await wishlist.remove(id);
        reload();
      }, 'Could not remove it'),
    );

  return (
    <Screen scroll>
      {data.wishes.length === 0 ? (
        <AppText variant="body" color={t.muted}>Note what you are thinking of buying. You will be told if you already own something like it.</AppText>
      ) : (
        <View style={{ gap: spacing.md }}>
          {data.wishes.map((w) => (
            <Card key={w.id} style={{ gap: spacing.sm }}>
              <AppText variant="heading">{w.name}</AppText>
              <AppText variant="caption" color={t.muted}>
                {[w.class_id ? prettyName(classById(w.class_id)?.name ?? '') : null, w.color, formatMoney(w.price_cents, w.currency)].filter(Boolean).join(' · ')}
              </AppText>
              {w.note ? <AppText variant="caption" color={t.muted}>{w.note}</AppText> : null}
              {w.owned.length ? (
                <AppText variant="caption" color={t.accent}>
                  You already own {w.owned.length} like this: {w.owned.slice(0, 3).map(garmentLabel).join(', ')}.
                </AppText>
              ) : null}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                <Button title="I bought it" variant="secondary" onPress={() => router.push(`/garment/new?wishId=${w.id}`)} />
                <Button title="Remove" variant="ghost" disabled={busy} onPress={() => remove(w.id, w.name)} />
              </View>
            </Card>
          ))}
        </View>
      )}

      <Card style={{ gap: spacing.md }}>
        <SectionHeader title="Add a wish" />
        <Field label="Name"><TextField value={form.name} onChangeText={(name) => set({ name })} placeholder="e.g. Linen shirt" /></Field>
        <Field label="Category"><ClassPicker value={classId} onChange={setClassId} /></Field>
        <Field label="Colour"><ColorPicker value={form.color} onChange={(color) => set({ color })} /></Field>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 2 }}>
            <Field label="Expected price"><TextField value={form.price} onChangeText={(price) => set({ price })} placeholder="Price" keyboardType="decimal-pad" /></Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Currency"><TextField value={form.currency} onChangeText={(currency) => set({ currency })} placeholder={data.currency ?? 'USD'} autoCapitalize="characters" maxLength={3} /></Field>
          </View>
        </View>
        <Field label="Note"><TextField value={form.note} onChangeText={(note) => set({ note })} placeholder="Shop, link, why" /></Field>
        <Button title="Add to wishlist" onPress={add} loading={busy} />
      </Card>
    </Screen>
  );
}
