import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShopPaymentAPI, type ShopPaymentInfo } from '../services/api';
import { uploadImage } from '../lib/uploadImage';
import { C, F, R, UI } from '../shared/design';
import { AppButton, AppCard } from '../shared/ui/AppUI';

/**
 * Дэлгүүрийн "Худалдан авагчаас төлбөр авах" тохиргоо — вэбийн Тохиргоо хуудастай ижил
 * (/api/store/payment-info). Худалдан авагч энэ данс / QR руу шууд шилжүүлнэ.
 */
const BANKS = [
  'Хаан банк',
  'Голомт банк',
  'Худалдаа хөгжлийн банк',
  'Төрийн банк',
  'Хас банк',
  'Богд банк',
  'Капитрон банк',
  'Ариг банк',
  'Тээвэр хөгжлийн банк',
  'Үндэсний хөрөнгө оруулалтын банк',
  'Чингис хаан банк',
  'М банк',
];

type Form = Required<{ [K in keyof ShopPaymentInfo]: NonNullable<ShopPaymentInfo[K]> }>;

const EMPTY: Form = { bankName: 'Хаан банк', accountNumber: '', accountHolder: '', qpayQrUrl: '', note: '', taxId: '', vatPayer: false };

export function ShopPaymentSettingsCard() {
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(EMPTY);
  const [uploading, setUploading] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);

  const { data, isLoading } = useQuery<any>({
    queryKey: ['shop-payment-info'],
    queryFn: () => ShopPaymentAPI.getMine(),
  });
  const enabled = !!data?.enabled;

  useEffect(() => {
    const p = data?.paymentInfo;
    if (!p) return;
    setForm({
      bankName: p.bankName || 'Хаан банк',
      accountNumber: p.accountNumber || '',
      accountHolder: p.accountHolder || '',
      qpayQrUrl: p.qpayQrUrl || '',
      note: p.note || '',
      taxId: p.taxId || '',
      vatPayer: !!p.vatPayer,
    });
  }, [data]);

  const saveMut = useMutation({
    mutationFn: () =>
      ShopPaymentAPI.saveMine({
        ...form,
        bankName: form.accountNumber.trim() ? form.bankName : '',
      }),
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      qc.invalidateQueries({ queryKey: ['shop-payment-info'] });
      Alert.alert('Амжилттай', 'Төлбөр хүлээн авах тохиргоо хадгалагдлаа.');
    },
    onError: (e: any) => Alert.alert('Алдаа', e?.message || 'Хадгалж чадсангүй.'),
  });

  const pickQr = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (r.canceled) return;
    setUploading(true);
    try {
      const url = await uploadImage(r.assets[0].uri);
      setForm((p) => ({ ...p, qpayQrUrl: url }));
    } catch {
      Alert.alert('Алдаа', 'Зураг хуулахад алдаа гарлаа');
    } finally {
      setUploading(false);
    }
  };

  const set = (key: keyof Form) => (value: string) => setForm((p) => ({ ...p, [key]: value }));

  return (
    <AppCard style={styles.card}>
      <View style={styles.row}>
        <Ionicons name="card-outline" size={20} color={C.store} />
        <Text style={styles.title}>Худалдан авагчаас төлбөр авах</Text>
      </View>
      <Text style={styles.muted}>
        Худалдан авагч мөнгөө энэ данс эсвэл QPay QR руу шууд шилжүүлнэ — eseller дамжуулахгүй. Мөнгө орсныг Захиалга хэсгээс баталгаажуулна.
      </Text>

      {isLoading ? (
        <ActivityIndicator color={C.store} />
      ) : (
        <>
          <View style={[styles.status, { backgroundColor: (enabled ? C.success : C.warning) + '1A' }]}>
            <Ionicons name={enabled ? 'checkmark-circle' : 'alert-circle-outline'} size={16} color={enabled ? C.success : C.warning} />
            <Text style={[styles.statusText, { color: enabled ? C.success : C.text }]}>
              {enabled ? 'Идэвхтэй — худалдан авагчид "Дэлгүүрт шууд" сонголт харагдана' : 'Идэвхгүй — данс эсвэл QR-аа оруулж хадгална уу'}
            </Text>
          </View>

          <Text style={styles.label}>Банк</Text>
          <TouchableOpacity activeOpacity={0.86} onPress={() => setBankOpen((v) => !v)} style={styles.input}>
            <Text style={{ ...F.small, color: C.text, flex: 1 }}>{form.bankName}</Text>
            <Ionicons name={bankOpen ? 'chevron-up' : 'chevron-down'} size={16} color={C.textMuted} />
          </TouchableOpacity>
          {bankOpen ? (
            <View style={styles.bankList}>
              {BANKS.map((b) => (
                <TouchableOpacity
                  key={b}
                  onPress={() => {
                    setForm((p) => ({ ...p, bankName: b }));
                    setBankOpen(false);
                  }}
                  style={styles.bankItem}
                >
                  <Text style={{ ...F.small, color: b === form.bankName ? C.store : C.text, fontWeight: b === form.bankName ? '900' : '400' }}>{b}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          <Text style={styles.label}>Дансны дугаар</Text>
          <TextInput value={form.accountNumber} onChangeText={set('accountNumber')} placeholder="5000xxxxxx" placeholderTextColor={C.textMuted} keyboardType="number-pad" style={styles.input} />
          <Text style={styles.label}>Данс эзэмшигчийн нэр</Text>
          <TextInput value={form.accountHolder} onChangeText={set('accountHolder')} placeholder="Банкинд бүртгэлтэй нэр" placeholderTextColor={C.textMuted} style={styles.input} />

          <Text style={styles.label}>QPay QR (заавал биш)</Text>
          <View style={[styles.row, { gap: R.md }]}>
            {form.qpayQrUrl ? (
              <Image source={{ uri: form.qpayQrUrl }} style={styles.qr} resizeMode="contain" />
            ) : (
              <View style={[styles.qr, styles.qrEmpty]}>
                <Ionicons name="qr-code-outline" size={26} color={C.textMuted} />
              </View>
            )}
            <View style={{ flex: 1, gap: R.xs }}>
              <AppButton label={uploading ? 'Хуулж байна' : 'QR зураг оруулах'} icon="image-outline" variant="ghost" disabled={uploading} onPress={pickQr} />
              {form.qpayQrUrl ? (
                <Text onPress={() => setForm((p) => ({ ...p, qpayQrUrl: '' }))} style={{ ...F.tiny, color: C.error, fontWeight: '900' }}>QR устгах</Text>
              ) : (
                <Text style={styles.tiny}>QPay Merchant аппаас дэлгүүрийнхээ QR-ийн зургийг аваад оруулна.</Text>
              )}
            </View>
          </View>

          <Text style={styles.label}>Худалдан авагчид харагдах заавар</Text>
          <TextInput value={form.note} onChangeText={set('note')} placeholder="ж: Шилжүүлсний дараа 9911xxxx руу мессеж бичнэ үү" placeholderTextColor={C.textMuted} multiline maxLength={300} style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]} />

          <View style={styles.taxBox}>
            <Text style={styles.label}>Татварын мэдээлэл (еБаримтад)</Text>
            <TextInput value={form.taxId} onChangeText={set('taxId')} placeholder="Регистр / ТТД" placeholderTextColor={C.textMuted} style={styles.input} />
            <View style={[styles.row, { justifyContent: 'space-between' }]}>
              <Text style={{ ...F.small, color: C.text }}>НӨАТ төлөгч</Text>
              <Switch value={form.vatPayer} onValueChange={(v) => setForm((p) => ({ ...p, vatPayer: v }))} />
            </View>
            <Text style={styles.tiny}>Худалдан авагчид харагдахгүй. еБаримтыг одоогоор өөрийн ПОС / еБаримт аппаараа гаргана.</Text>
          </View>

          <AppButton
            label={saveMut.isPending ? 'Хадгалж байна...' : 'Төлбөрийн тохиргоо хадгалах'}
            icon="save-outline"
            disabled={saveMut.isPending || uploading}
            onPress={() => saveMut.mutate()}
            style={{ backgroundColor: C.store, borderColor: C.store }}
          />
        </>
      )}
    </AppCard>
  );
}

const styles = StyleSheet.create({
  card: { gap: R.sm, marginTop: R.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: R.xs },
  title: { ...F.h4, color: C.text },
  muted: { ...F.small, color: C.textSub, lineHeight: 19 },
  tiny: { ...F.tiny, color: C.textMuted, lineHeight: 16 },
  label: { ...F.small, color: C.textSub, fontWeight: '800' },
  status: { flexDirection: 'row', alignItems: 'center', gap: R.xs, padding: R.sm, borderRadius: UI.controlRadius },
  statusText: { flex: 1, ...F.tiny, fontWeight: '800' },
  input: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.bgInput,
    borderRadius: UI.controlRadius,
    paddingHorizontal: R.md,
    paddingVertical: R.sm,
    color: C.text,
    fontSize: 14,
    borderWidth: 1,
    borderColor: C.border,
  },
  bankList: { borderWidth: 1, borderColor: C.border, borderRadius: UI.controlRadius, overflow: 'hidden' },
  bankItem: { paddingHorizontal: R.md, paddingVertical: R.sm, borderBottomWidth: 1, borderBottomColor: C.border, backgroundColor: C.bgCard },
  qr: { width: 88, height: 88, borderRadius: UI.controlRadius, backgroundColor: '#FFFFFF' },
  qrEmpty: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: C.border, backgroundColor: C.bgSection },
  taxBox: { gap: R.xs, padding: R.sm, borderRadius: UI.controlRadius, backgroundColor: C.bgSection },
});
