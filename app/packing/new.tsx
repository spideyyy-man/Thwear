import React, { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { Button, Screen, ScreenHeader } from '../../src/components/ui';
import { PackingForm, emptyPackingForm, type PackingFormState } from '../../src/components/PackingForm';
import { useAction, useUnsavedGuard } from '../../src/components/screen-helpers';
import { spacing } from '../../src/theme';
import { validatePackingList } from '../../src/features/packing/validation';
import { newId, nowIso } from '../../src/services/ids';

/** A new trip list starts empty: clothes are added on the list screen. */
export default function NewPackingListScreen() {
  const router = useRouter();
  const { packing } = useDb();
  const [form, setForm] = useState<PackingFormState>(emptyPackingForm);
  const [errors, setErrors] = useState<string[]>([]);
  const { busy, run } = useAction();
  const allowLeave = useUnsavedGuard(
    form.name.trim() !== '' || form.start_date.trim() !== '' || form.end_date.trim() !== '' || form.note.trim() !== '',
  );

  function save() {
    const check = validatePackingList(form);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors([]);
    void run(async () => {
      const id = newId();
      await packing.create(id, form, nowIso());
      allowLeave();
      router.replace(`/packing/${id}`);
    }, 'Could not create the list');
  }

  return (
    <Screen scroll>
      <View style={{ gap: spacing.lg }}>
        <ScreenHeader rule title="New packing list" subtitle="Pack clothes from your closet for a trip" />
        <PackingForm value={form} onChange={setForm} errors={errors} />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button title="Create list" onPress={save} loading={busy} style={{ flex: 1 }} />
          <Button title="Cancel" variant="secondary" onPress={() => router.back()} style={{ flex: 1 }} />
        </View>
      </View>
    </Screen>
  );
}
