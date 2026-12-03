import React, { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExpiryDateScannerModal } from '@/components/ExpiryDateScannerModal';
import {
  GROCERY_CATEGORIES,
  PANTRY_LOCATIONS,
  PANTRY_LOCATION_MAP,
  STOCK_LEVELS,
} from '@/constants/categories';
import { useLarder } from '@/db/LarderContext';
import {
  GROCERY_CATEGORY_LABELS,
  PANTRY_LOCATION_LABELS,
  STOCK_LEVEL_LABELS,
} from '@/i18n/translations';
import type { BarcodeLookupResult } from '@/services/barcodeService';
import type { ThemeColors } from '@/theme/colors';
import type {
  GroceryCategory,
  PantryItem,
  PantryItemInput,
  PantryLocation,
  StockLevel,
} from '@/types/larder';
import { addDaysIso, getTodayIso, parseIsoDate } from '@/utils/dates';
import { hapticSelection, hapticSuccess } from '@/utils/haptics';

interface PantryItemModalProps {
  visible: boolean;
  editingItem: PantryItem | null;
  defaultLocation?: PantryLocation;
  scannedPrefill?: BarcodeLookupResult | null;
  onClose: () => void;
  onSave: (input: PantryItemInput, editingId?: number) => Promise<void>;
  onDelete?: (id: number) => Promise<void>;
}

function PantryItemForm({
  editingItem,
  defaultLocation,
  scannedPrefill,
  onClose,
  onSave,
  onDelete,
}: {
  editingItem: PantryItem | null;
  defaultLocation: PantryLocation;
  scannedPrefill?: BarcodeLookupResult | null;
  onClose: () => void;
  onSave: PantryItemModalProps['onSave'];
  onDelete?: PantryItemModalProps['onDelete'];
}) {
  const { colors, language, t, stapleHistory, saveBarcodeMapping } = useLarder();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const initialLocation =
    editingItem?.location ?? scannedPrefill?.location ?? defaultLocation;
  const initialCategory =
    editingItem?.category ??
    scannedPrefill?.category ??
    PANTRY_LOCATION_MAP[defaultLocation].defaultGroceryCategory;

  const [name, setName] = useState(editingItem?.name ?? scannedPrefill?.name ?? '');
  const [location, setLocation] = useState<PantryLocation>(initialLocation);
  const [stockLevel, setStockLevel] = useState<StockLevel>(
    editingItem?.stockLevel ?? 'in_stock'
  );
  const [qtyText, setQtyText] = useState(() => {
    if (editingItem && editingItem.quantity !== null) return String(editingItem.quantity);
    if (scannedPrefill && scannedPrefill.quantity !== null) {
      return String(scannedPrefill.quantity);
    }
    return '';
  });
  const [unit, setUnit] = useState(editingItem?.unit ?? scannedPrefill?.unit ?? '');
  const [category, setCategory] = useState<GroceryCategory>(initialCategory);
  const [expiresAt, setExpiresAt] = useState(
    editingItem?.expiresAt ?? scannedPrefill?.expiresAt ?? ''
  );
  const [notes, setNotes] = useState(editingItem?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [expiryScannerOpen, setExpiryScannerOpen] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const fieldYMapRef = useRef<Record<string, number>>({});
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const scrollFieldIntoView = (fieldKey: string) => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const y = fieldYMapRef.current[fieldKey];
      if (typeof y === 'number') {
        scrollViewRef.current?.scrollTo({
          y: Math.max(0, y - 96),
          animated: true,
        });
      }
    }, 150);
  };

  const suggestions = useMemo(() => {
    if (editingItem) return [];
    const q = name.trim().toLowerCase();
    if (!q) return [];
    return stapleHistory
      .filter(
        (h) =>
          h.name.toLowerCase().includes(q) &&
          h.name.toLowerCase() !== q
      )
      .slice(0, 4);
  }, [editingItem, name, stapleHistory]);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert(t.missingNameTitle, t.missingNameMsg);
      return;
    }

    let parsedQty: number | null = null;
    if (qtyText.trim()) {
      const n = Number(qtyText.replace(',', '.'));
      if (!Number.isFinite(n) || n <= 0) {
        Alert.alert(t.invalidQtyTitle, t.invalidQtyMsg);
        return;
      }
      parsedQty = Math.round(n * 100) / 100;
    }

    const trimmedExp = expiresAt.trim();
    if (trimmedExp && !parseIsoDate(trimmedExp)) {
      Alert.alert(t.invalidDateTitle, t.invalidDateMsg);
      return;
    }

    try {
      setSaving(true);
      await onSave(
        {
          name: trimmed,
          location,
          stockLevel,
          quantity: parsedQty,
          unit: unit.trim(),
          category,
          expiresAt: trimmedExp || null,
          notes: notes.trim(),
        },
        editingItem?.id
      );
      if (scannedPrefill?.barcode) {
        await saveBarcodeMapping({
          barcode: scannedPrefill.barcode,
          name: trimmed,
          category,
          location,
          unit: unit.trim(),
        });
      }
      hapticSuccess();
      onClose();
    } catch (e) {
      Alert.alert(t.saveFailedTitle, e instanceof Error ? e.message : t.saveFailedTitle);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!editingItem || !onDelete) return;
    Alert.alert(t.removePantryItemTitle, t.removePantryItemMsg(editingItem.name), [
      { text: t.cancel, style: 'cancel' },
      {
        text: t.deleteLabel,
        style: 'destructive',
        onPress: async () => {
          await onDelete(editingItem.id);
          onClose();
        },
      },
    ]);
  };

  const expiryPresets = [
    { label: t.expiryPresetDays(2), days: 2 },
    { label: t.expiryPresetDays(5), days: 5 },
    { label: t.expiryPresetWeek, days: 7 },
    { label: t.expiryPresetMonth, days: 30 },
  ];

  return (
    <KeyboardAvoidingView
      style={[styles.sheet, { paddingTop: Math.max(insets.top, 16) }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.header}>
        <Text style={styles.title}>
          {editingItem ? t.editPantryTitle : t.addToPantryTitle}
        </Text>
        <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
          <Ionicons name="close" size={22} color={colors.text} />
        </Pressable>
      </View>

      <ScrollView
        ref={scrollViewRef}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom:
              keyboardHeight > 0
                ? keyboardHeight + 140
                : Math.max(insets.bottom, 24),
          },
        ]}
      >
        {scannedPrefill ? (
          <View style={styles.barcodeNotice}>
            <Ionicons name="barcode-outline" size={17} color={colors.primary} />
            <Text style={styles.barcodeNoticeText}>
              {scannedPrefill.source === 'local'
                ? t.barcodeMatchedLocal(scannedPrefill.barcode)
                : scannedPrefill.source === 'openfoodfacts'
                  ? t.barcodeMatchedOnline(scannedPrefill.barcode)
                  : t.barcodeNewPrompt(scannedPrefill.barcode)}
              {scannedPrefill.expiresAt
                ? `\n${t.barcodeExpiryDetected(scannedPrefill.expiresAt)}`
                : ''}
            </Text>
          </View>
        ) : null}

        <Text style={styles.label}>{t.itemNameLabel}</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={t.pantryNamePlaceholder}
          placeholderTextColor={colors.textMuted}
          style={styles.input}
          autoFocus={!editingItem && !scannedPrefill?.name}
        />

        {suggestions.length > 0 ? (
          <View style={styles.suggestionRow}>
            {suggestions.map((s) => (
              <Pressable
                key={s.normalizedName}
                onPress={() => {
                  hapticSelection();
                  setName(s.name);
                  setCategory(s.category);
                  setLocation(s.location);
                  if (s.unit && !unit) setUnit(s.unit);
                }}
                style={styles.suggestionPill}
              >
                <Text style={styles.suggestionText}>{s.name}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <Text style={styles.label}>{t.storageLocationLabel}</Text>
        <View style={styles.chipGrid}>
          {PANTRY_LOCATIONS.map((loc) => {
            const active = location === loc.id;
            return (
              <Pressable
                key={loc.id}
                onPress={() => {
                  hapticSelection();
                  setLocation(loc.id);
                  if (!editingItem && !scannedPrefill) {
                    setCategory(loc.defaultGroceryCategory);
                  }
                }}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Ionicons
                  name={loc.icon}
                  size={15}
                  color={active ? colors.white : colors.textSecondary}
                />
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {PANTRY_LOCATION_LABELS[language][loc.id]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>{t.stockLevelLabel}</Text>
        <View style={styles.stockRow}>
          {STOCK_LEVELS.map((lvl) => {
            const active = stockLevel === lvl.id;
            const activeBg =
              lvl.id === 'in_stock'
                ? colors.primary
                : lvl.id === 'low'
                  ? colors.warning
                  : colors.danger;
            return (
              <Pressable
                key={lvl.id}
                onPress={() => {
                  hapticSelection();
                  setStockLevel(lvl.id);
                }}
                style={[
                  styles.stockBtn,
                  active && { backgroundColor: activeBg, borderColor: activeBg },
                ]}
              >
                <Text style={[styles.stockText, active && { color: colors.white }]}>
                  {STOCK_LEVEL_LABELS[language][lvl.id]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View
          style={styles.row}
          onLayout={(e) => {
            fieldYMapRef.current.qty = e.nativeEvent.layout.y;
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{t.qtyOptionalLabel}</Text>
            <TextInput
              value={qtyText}
              onChangeText={setQtyText}
              onFocus={() => scrollFieldIntoView('qty')}
              keyboardType="decimal-pad"
              placeholder="500"
              placeholderTextColor={colors.textMuted}
              style={styles.input}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{t.unitOptionalLabel}</Text>
            <TextInput
              value={unit}
              onChangeText={setUnit}
              onFocus={() => scrollFieldIntoView('qty')}
              placeholder={t.unitPlaceholder}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              style={styles.input}
            />
          </View>
        </View>

        <View
          onLayout={(e) => {
            fieldYMapRef.current.expiry = e.nativeEvent.layout.y;
          }}
        >
          <Text style={styles.label}>{t.expiryOptionalLabel}</Text>
          <View style={styles.expiryInputRow}>
            <TextInput
              value={expiresAt}
              onChangeText={setExpiresAt}
              onFocus={() => scrollFieldIntoView('expiry')}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { flex: 1 }]}
            />
            <Pressable
              onPress={() => {
                Keyboard.dismiss();
                hapticSelection();
                setExpiryScannerOpen(true);
              }}
              style={({ pressed }) => [
                styles.scanDateBtn,
                pressed && { opacity: 0.78 },
              ]}
              accessibilityLabel={t.scanExpiryTitle}
            >
              <Ionicons name="scan-outline" size={18} color={colors.primaryText} />
              <Text style={styles.scanDateBtnText}>{t.scanDateBtn}</Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.presetRow}>
          {expiryPresets.map((p) => (
            <Pressable
              key={p.label}
              onPress={() => {
                hapticSelection();
                setExpiresAt(addDaysIso(getTodayIso(), p.days));
              }}
              style={styles.presetPill}
            >
              <Text style={styles.presetText}>{p.label}</Text>
            </Pressable>
          ))}
          {expiresAt ? (
            <Pressable
              onPress={() => setExpiresAt('')}
              style={[styles.presetPill, { borderColor: colors.danger }]}
            >
              <Text style={[styles.presetText, { color: colors.danger }]}>
                {t.clear}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <Text style={styles.label}>{t.aisleRestockLabel}</Text>
        <View style={styles.chipGrid}>
          {GROCERY_CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <Pressable
                key={cat.id}
                onPress={() => {
                  hapticSelection();
                  setCategory(cat.id);
                }}
                style={[styles.chip, active && styles.chipAccentActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {GROCERY_CATEGORY_LABELS[language][cat.id].shortLabel}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View
          onLayout={(e) => {
            fieldYMapRef.current.notes = e.nativeEvent.layout.y;
          }}
        >
          <Text style={styles.label}>{t.notesOptionalLabel}</Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            onFocus={() => scrollFieldIntoView('notes')}
            placeholder={t.notesPlaceholder}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </View>

        <Pressable
          disabled={saving}
          onPress={handleSave}
          style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.85 }]}
        >
          <Text style={styles.saveBtnText}>
            {saving ? t.saving : editingItem ? t.saveChanges : t.addToPantryTitle}
          </Text>
        </Pressable>

        {editingItem && onDelete ? (
          <Pressable onPress={handleDelete} style={styles.deleteBtn}>
            <Ionicons name="trash-outline" size={16} color={colors.danger} />
            <Text style={styles.deleteBtnText}>{t.deleteItemBtn}</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <ExpiryDateScannerModal
        visible={expiryScannerOpen}
        onClose={() => setExpiryScannerOpen(false)}
        onDetected={(iso) => setExpiresAt(iso)}
      />
    </KeyboardAvoidingView>
  );
}

export function PantryItemModal({
  visible,
  editingItem,
  defaultLocation = 'fridge',
  scannedPrefill = null,
  onClose,
  onSave,
  onDelete,
}: PantryItemModalProps) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      {visible ? (
        <PantryItemForm
          key={
            editingItem
              ? `edit-${editingItem.id}`
              : scannedPrefill
                ? `scan-${scannedPrefill.barcode}`
                : `new-${defaultLocation}`
          }
          editingItem={editingItem}
          defaultLocation={defaultLocation}
          scannedPrefill={scannedPrefill}
          onClose={onClose}
          onSave={onSave}
          onDelete={onDelete}
        />
      ) : null}
    </Modal>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    sheet: {
      flex: 1,
      backgroundColor: c.bg,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    title: {
      fontSize: 20,
      fontWeight: '700',
      color: c.text,
    },
    closeBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: c.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    content: {
      padding: 20,
    },
    barcodeNotice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: 12,
      backgroundColor: c.primarySoft,
      marginBottom: 8,
    },
    barcodeNoticeText: {
      flex: 1,
      fontSize: 13,
      fontWeight: '600',
      color: c.primaryText,
    },
    label: {
      fontSize: 12,
      fontWeight: '700',
      color: c.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 6,
      marginTop: 12,
    },
    input: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 15,
      color: c.text,
    },
    suggestionRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 8,
    },
    suggestionPill: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: c.primarySoft,
    },
    suggestionText: {
      fontSize: 12,
      fontWeight: '700',
      color: c.primaryText,
    },
    row: {
      flexDirection: 'row',
      gap: 10,
    },
    expiryInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    scanDateBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      height: 46,
      paddingHorizontal: 13,
      borderRadius: 12,
      backgroundColor: c.primarySoft,
    },
    scanDateBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: c.primaryText,
    },
    chipGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    chipActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipAccentActive: {
      backgroundColor: c.accent,
      borderColor: c.accent,
    },
    chipText: {
      fontSize: 13,
      fontWeight: '600',
      color: c.textSecondary,
    },
    chipTextActive: {
      color: c.white,
    },
    stockRow: {
      flexDirection: 'row',
      gap: 8,
    },
    stockBtn: {
      flex: 1,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
    },
    stockText: {
      fontSize: 13,
      fontWeight: '700',
      color: c.textSecondary,
    },
    presetRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 8,
      flexWrap: 'wrap',
    },
    presetPill: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: c.surfaceAlt,
      borderWidth: 1,
      borderColor: c.border,
    },
    presetText: {
      fontSize: 12,
      fontWeight: '600',
      color: c.textSecondary,
    },
    saveBtn: {
      marginTop: 22,
      paddingVertical: 14,
      borderRadius: 14,
      backgroundColor: c.primary,
      alignItems: 'center',
    },
    saveBtnText: {
      fontSize: 16,
      fontWeight: '700',
      color: c.white,
    },
    deleteBtn: {
      marginTop: 12,
      paddingVertical: 12,
      borderRadius: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    deleteBtnText: {
      fontSize: 14,
      fontWeight: '600',
      color: c.danger,
    },
  });
