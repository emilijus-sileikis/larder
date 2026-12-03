import React, { type ComponentRef, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLarder } from '@/db/LarderContext';
import type { ThemeColors } from '@/theme/colors';
import { extractExpiryDatesFromOcrLines } from '@/utils/expiryDateParser';
import { hapticMedium, hapticSelection, hapticSuccess } from '@/utils/haptics';
import {
  isOnDeviceOcrAvailable,
  recognizeTextFromImageAsync,
} from '../../modules/larder-ocr';

interface ExpiryDateScannerModalProps {
  visible: boolean;
  onClose: () => void;
  onDetected: (isoDate: string) => void;
}

function ExpiryDateScannerContent({
  onClose,
  onDetected,
}: {
  onClose: () => void;
  onDetected: (isoDate: string) => void;
}) {
  const { colors, t } = useLarder();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [detectedCandidates, setDetectedCandidates] = useState<string[]>([]);
  const cameraRef = useRef<ComponentRef<typeof CameraView>>(null);

  const ocrSupported = isOnDeviceOcrAvailable();

  const handleCapture = async () => {
    if (scanning || !cameraRef.current) return;
    if (!ocrSupported) {
      setStatusMessage(t.scanExpiryUnavailable);
      return;
    }

    hapticMedium();
    setScanning(true);
    setStatusMessage(null);
    setDetectedCandidates([]);

    let tempUri: string | null = null;
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.75,
        skipProcessing: false,
      });
      if (!photo?.uri) {
        setStatusMessage(t.scanExpiryNoDate);
        return;
      }
      tempUri = photo.uri;

      const lines = await recognizeTextFromImageAsync(photo.uri);
      const parsed = extractExpiryDatesFromOcrLines(lines);

      if (parsed.candidates.length === 1 && parsed.bestDate) {
        hapticSuccess();
        onDetected(parsed.bestDate);
        onClose();
        return;
      }

      if (parsed.candidates.length > 1) {
        hapticSuccess();
        setDetectedCandidates(parsed.candidates);
        return;
      }

      setStatusMessage(t.scanExpiryNoDate);
    } catch {
      setStatusMessage(t.scanExpiryNoDate);
    } finally {
      if (tempUri) {
        try {
          const tempFile = new File(tempUri);
          if (tempFile.exists) tempFile.delete();
        } catch {
          // ignore temp cleanup errors
        }
      }
      setScanning(false);
    }
  };

  return (
    <View style={styles.root}>
      {!permission?.granted ? (
        <View style={[styles.permWrap, { paddingTop: Math.max(insets.top, 20) }]}>
          <Pressable
            onPress={onClose}
            style={[styles.permClose, { top: Math.max(insets.top, 16) + 8 }]}
          >
            <Ionicons name="close" size={22} color={colors.text} />
          </Pressable>
          <View style={styles.permCard}>
            <Ionicons name="calendar-outline" size={44} color={colors.primary} />
            <Text style={styles.permTitle}>{t.scanExpiryTitle}</Text>
            <Text style={styles.permDesc}>{t.scanPermissionNeeded}</Text>
            <Pressable
              onPress={() => requestPermission()}
              style={styles.permBtn}
            >
              <Text style={styles.permBtnText}>{t.grantCameraBtn}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.cameraContainer}>
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={torch}
          />

          <View
            style={[
              styles.topBar,
              { paddingTop: Math.max(insets.top, 16) + 6 },
            ]}
          >
            <Pressable onPress={onClose} style={styles.overlayBtn}>
              <Ionicons name="close" size={22} color="#FFFFFF" />
            </Pressable>
            <Text style={styles.cameraTitle}>{t.scanExpiryTitle}</Text>
            <Pressable
              onPress={() => {
                hapticSelection();
                setTorch((v) => !v);
              }}
              style={[styles.overlayBtn, torch && { backgroundColor: colors.primary }]}
            >
              <Ionicons
                name={torch ? 'flash' : 'flash-outline'}
                size={20}
                color="#FFFFFF"
              />
            </Pressable>
          </View>

          <View style={styles.reticleWrap} pointerEvents="none">
            <View style={styles.reticle} />
            <View style={styles.hintPill}>
              {scanning ? (
                <>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                  <Text style={styles.hintText}>{t.scanExpiryReading}</Text>
                </>
              ) : (
                <Text style={styles.hintText}>
                  {statusMessage ?? t.scanExpiryHint}
                </Text>
              )}
            </View>
          </View>

          <View
            style={[
              styles.bottomBar,
              { paddingBottom: Math.max(insets.bottom, 20) + 12 },
            ]}
          >
            {detectedCandidates.length > 0 ? (
              <View style={styles.pickCard}>
                <Text style={styles.pickTitle}>{t.scanExpiryPickDate}</Text>
                <View style={styles.pickRow}>
                  {detectedCandidates.map((iso, idx) => (
                    <Pressable
                      key={iso}
                      onPress={() => {
                        hapticSuccess();
                        onDetected(iso);
                        onClose();
                      }}
                      style={[styles.pickPill, idx === 0 && styles.pickPillPrimary]}
                    >
                      <Text
                        style={[
                          styles.pickPillText,
                          idx === 0 && styles.pickPillTextPrimary,
                        ]}
                      >
                        {iso}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Pressable
                  onPress={() => setDetectedCandidates([])}
                  style={styles.rescanLink}
                >
                  <Text style={styles.rescanText}>{t.scanExpiryRetry}</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                disabled={scanning}
                onPress={handleCapture}
                style={({ pressed }) => [
                  styles.captureBtn,
                  scanning && { opacity: 0.65 },
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Ionicons name="scan-outline" size={20} color="#FFFFFF" />
                <Text style={styles.captureBtnText}>
                  {scanning ? t.scanExpiryReading : t.scanExpiryAction}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

export function ExpiryDateScannerModal({
  visible,
  onClose,
  onDetected,
}: ExpiryDateScannerModalProps) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      {visible ? (
        <ExpiryDateScannerContent onClose={onClose} onDetected={onDetected} />
      ) : null}
    </Modal>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: '#000000',
    },
    permWrap: {
      flex: 1,
      backgroundColor: c.bg,
      paddingHorizontal: 24,
      justifyContent: 'center',
    },
    permClose: {
      position: 'absolute',
      right: 20,
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: c.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    permCard: {
      backgroundColor: c.surface,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      padding: 24,
      alignItems: 'center',
      gap: 12,
    },
    permTitle: {
      fontSize: 20,
      fontWeight: '700',
      color: c.text,
    },
    permDesc: {
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
      textAlign: 'center',
    },
    permBtn: {
      marginTop: 6,
      paddingHorizontal: 22,
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: c.primary,
    },
    permBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: c.white,
    },
    cameraContainer: {
      flex: 1,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
    },
    overlayBtn: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: 'rgba(0,0,0,0.55)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    cameraTitle: {
      fontSize: 17,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    reticleWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 16,
      paddingHorizontal: 20,
    },
    reticle: {
      width: 280,
      height: 92,
      borderRadius: 16,
      borderWidth: 2.5,
      borderColor: '#FFFFFF',
      backgroundColor: 'rgba(255,255,255,0.08)',
    },
    hintPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: 'rgba(0,0,0,0.72)',
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 999,
      maxWidth: '92%',
    },
    hintText: {
      fontSize: 13,
      fontWeight: '600',
      color: '#FFFFFF',
      textAlign: 'center',
    },
    bottomBar: {
      paddingHorizontal: 20,
      alignItems: 'center',
    },
    captureBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 9,
      backgroundColor: c.primary,
      paddingHorizontal: 28,
      paddingVertical: 15,
      borderRadius: 999,
      minWidth: 220,
    },
    captureBtnText: {
      fontSize: 16,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    pickCard: {
      width: '100%',
      backgroundColor: c.surface,
      borderRadius: 18,
      padding: 16,
      gap: 12,
    },
    pickTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: c.text,
      textAlign: 'center',
    },
    pickRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 8,
    },
    pickPill: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: c.surfaceAlt,
      borderWidth: 1,
      borderColor: c.border,
    },
    pickPillPrimary: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    pickPillText: {
      fontSize: 14,
      fontWeight: '700',
      color: c.text,
    },
    pickPillTextPrimary: {
      color: '#FFFFFF',
    },
    rescanLink: {
      alignSelf: 'center',
      paddingVertical: 4,
    },
    rescanText: {
      fontSize: 13,
      fontWeight: '600',
      color: c.textSecondary,
    },
  });
