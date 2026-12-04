import React, { useEffect, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from './ui';
import { ImageService } from '../services/images';
import { radius, useTheme } from '../theme';

/** The small cached copy of a stored photo, or the photo itself if one cannot be made. */
function useThumbnail(uri: string | null, full: boolean): string | null {
  const small = !full && uri?.startsWith('file:') ? uri : null;
  const [made, setMade] = useState<{ from: string; uri: string } | null>(null);
  useEffect(() => {
    if (!small) return;
    let active = true;
    ImageService.thumbnail(small).then(
      (thumb) => active && setMade({ from: small, uri: thumb }),
      // No thumbnail is only a speed loss; the original still shows (or reports itself missing).
      () => active && setMade({ from: small, uri: small }),
    );
    return () => {
      active = false;
    };
  }, [small]);
  if (!small) return uri;
  return made?.from === small ? made.uri : null;
}

/** A garment photo that stays usable when the file is missing. Pass `full` for large views. */
export function GarmentThumb({
  uri,
  style,
  fit = 'cover',
  iconSize = 26,
  label,
  full = false,
}: {
  uri: string | null;
  style?: StyleProp<ViewStyle>;
  fit?: 'cover' | 'contain';
  iconSize?: number;
  label?: string;
  full?: boolean;
}) {
  const t = useTheme();
  const [failed, setFailed] = useState<string | null>(null);
  const source = useThumbnail(uri, full);
  const broken = source != null && failed === source;
  return (
    <View
      accessible={!!label}
      accessibilityRole={label ? 'image' : undefined}
      accessibilityLabel={label}
      style={[
        { aspectRatio: 1, borderRadius: radius.md, overflow: 'hidden', backgroundColor: t.bgElevated, alignItems: 'center', justifyContent: 'center' },
        style,
      ]}
    >
      {source && !broken ? (
        <Image source={{ uri: source }} style={{ width: '100%', height: '100%' }} contentFit={fit} recyclingKey={source} onError={() => setFailed(source)} />
      ) : uri && !broken ? null : (
        <>
          <Ionicons name={broken ? 'image-outline' : 'shirt-outline'} size={iconSize} color={t.muted} />
          {broken && iconSize > 30 ? <AppText variant="caption" color={t.muted}>Photo file is missing</AppText> : null}
        </>
      )}
    </View>
  );
}
