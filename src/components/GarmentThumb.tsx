import React, { useEffect, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from './ui';
import { useReducedMotion } from './motion';
import { ImageService } from '../services/images';
import { radius, useTheme } from '../theme';

/** The small cached copy of a stored photo, or the photo itself if one cannot be made or shown. */
function useThumbnail(uri: string | null, full: boolean) {
  const small = !full && uri?.startsWith('file:') ? uri : null;
  const [made, setMade] = useState<{ from: string; uri: string } | null>(null);
  useEffect(() => {
    if (!small || ImageService.readyThumbnail(small)) return;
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
  const showOriginal = () => {
    if (!small) return;
    ImageService.forgetThumbnail(small);
    setMade({ from: small, uri: small });
  };
  const source = !small ? uri : made?.from === small ? made.uri : ImageService.readyThumbnail(small);
  return { source, showOriginal };
}

/**
 * A garment photo that stays usable when the file is missing. Pass `full` for large views, and
 * `borderWidth: 0` in `style` where the parent already draws the frame.
 */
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
  const calm = useReducedMotion();
  const { source, showOriginal } = useThumbnail(uri, full);
  // A large photo takes a moment to decode; its thumbnail is often there already.
  const preview = full && uri ? ImageService.readyThumbnail(uri) : null;
  const broken = source != null && failed === source;
  const missing = !uri || broken;
  return (
    <View
      accessible={!!label}
      accessibilityRole={label ? 'image' : undefined}
      accessibilityLabel={label}
      style={[
        { aspectRatio: 1, borderRadius: radius.md, borderWidth: 1, borderColor: t.border, overflow: 'hidden', backgroundColor: missing ? t.accentSoft : t.bgElevated, alignItems: 'center', justifyContent: 'center' },
        style,
      ]}
    >
      {source && !broken ? (
        <Image
          source={{ uri: source }}
          style={{ width: '100%', height: '100%' }}
          contentFit={fit}
          recyclingKey={source}
          placeholder={preview ? { uri: preview } : undefined}
          placeholderContentFit={fit}
          transition={preview && !calm ? 180 : 0}
          onError={() => (source === uri ? setFailed(source) : showOriginal())}
        />
      ) : !missing ? null : (
        <>
          <Ionicons name={broken ? 'image-outline' : 'shirt-outline'} size={iconSize} color={t.muted} />
          {broken && iconSize > 30 ? <AppText variant="caption" color={t.muted}>Photo file is missing</AppText> : null}
        </>
      )}
    </View>
  );
}
