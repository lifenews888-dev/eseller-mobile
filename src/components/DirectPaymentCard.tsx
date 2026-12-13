import { useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { OrderAPI } from '../services/api';
import { C, F, R, UI } from '../shared/design';
import { AppButton, AppCard } from '../shared/ui/AppUI';

/**
 * Шууд төлбөр — худалдан авагч мөнгөө ДЭЛГҮҮРИЙН өөрийн данс / QPay QR руу шилжүүлнэ.
 * eseller мөнгө хадгалахгүй; дэлгүүр хүлээн авснаа баталгаажуулна.
 */
type PaymentState = {
  orderId: string;
  amount: number;
  reference: string;
  shopName: string | null;
  shopPhone: string | null;
  payTo: {
    bankName: string | null;
    accountNumber: string | null;
    accountHolder: string | null;
    qpayQrUrl: string | null;
    note: string | null;
  } | null;
  state: 'awaiting' | 'buyer_paid' | 'confirmed' | 'cancelled';
};

export function DirectPaymentCard({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery<PaymentState>({
    queryKey: ['order-payment', orderId],
    queryFn: () => OrderAPI.paymentInfo(orderId) as unknown as Promise<PaymentState>,
    enabled: !!orderId,
    // Дэлгүүр баталгаажуулахыг 10 секунд тутам шалгана
    refetchInterval: (query) => {
      const s = query.state.data?.state;
      return s === 'confirmed' || s === 'cancelled' ? false : 10_000;
    },
  });

  const paidMut = useMutation({
    mutationFn: () => OrderAPI.paymentAction(orderId, 'buyer_paid'),
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      qc.invalidateQueries({ queryKey: ['order-payment', orderId] });
      Alert.alert('Баярлалаа', 'Дэлгүүрт мэдэгдлээ. Дансаа шалгаад баталгаажуулмагц захиалга тань баталгаажна.');
    },
    onError: (e: any) => Alert.alert('Алдаа', e?.message || 'Мэдэгдэж чадсангүй.'),
  });

  if (isLoading) {
    return (
      <AppCard style={styles.card}>
        <ActivityIndicator color={C.brand} />
        <Text style={styles.muted}>Төлбөрийн мэдээлэл ачаалж байна...</Text>
      </AppCard>
    );
  }

  if (isError || !data) {
    return (
      <AppCard style={styles.card}>
        <Text style={styles.muted}>{(error as Error)?.message || 'Төлбөрийн мэдээлэл ачаалж чадсангүй.'}</Text>
        <AppButton label="Дахин оролдох" icon="refresh" variant="ghost" onPress={() => refetch()} />
      </AppCard>
    );
  }

  if (data.state === 'confirmed') {
    return (
      <AppCard style={[styles.card, { borderColor: C.success + '55' }]}>
        <View style={styles.titleRow}>
          <Ionicons name="checkmark-circle" size={20} color={C.success} />
          <Text style={[styles.title, { color: C.success }]}>Төлбөр баталгаажлаа</Text>
        </View>
        <Text style={styles.muted}>{data.shopName || 'Дэлгүүр'} төлбөрийг хүлээн авч, захиалга баталгаажлаа.</Text>
      </AppCard>
    );
  }

  const pay = data.payTo;

  return (
    <AppCard style={styles.card}>
      <View style={styles.titleRow}>
        <Ionicons name="storefront-outline" size={20} color={C.brand} />
        <Text style={styles.title}>Дэлгүүрт шууд төлөх</Text>
      </View>
      <Text style={styles.muted}>
        Төлбөр {data.shopName || 'дэлгүүрийн'} өөрийн дансанд шууд орно. Гүйлгээний утгад захиалгын дугаараа заавал бичнэ үү.
      </Text>

      <CopyRow label="Дүн" value={`${Math.round(data.amount).toLocaleString()}₮`} copyValue={String(Math.round(data.amount))} />
      <CopyRow label="Гүйлгээний утга" value={data.reference} />

      {pay?.accountNumber ? (
        <View style={{ gap: R.xs }}>
          <Text style={styles.subTitle}>Банкны шилжүүлэг</Text>
          {pay.bankName ? <CopyRow label="Банк" value={pay.bankName} /> : null}
          <CopyRow label="Дансны дугаар" value={pay.accountNumber} />
          {pay.accountHolder ? <CopyRow label="Данс эзэмшигч" value={pay.accountHolder} /> : null}
        </View>
      ) : null}

      {pay?.qpayQrUrl ? (
        <View style={{ alignItems: 'center', gap: R.xs }}>
          <Text style={styles.subTitle}>Дэлгүүрийн QPay QR</Text>
          <Image source={{ uri: pay.qpayQrUrl }} style={styles.qr} resizeMode="contain" accessibilityLabel="Дэлгүүрийн QPay QR" />
          <Text style={[styles.muted, { textAlign: 'center' }]}>
            Зургийг дарж хадгалаад банкны аппаасаа уншуулна. Дүнгээ {Math.round(data.amount).toLocaleString()}₮ гэж өөрөө оруулна.
          </Text>
        </View>
      ) : null}

      {pay?.note ? <Text style={styles.note}>{pay.note}</Text> : null}

      {data.state === 'awaiting' ? (
        <AppButton
          label={paidMut.isPending ? 'Мэдэгдэж байна' : 'Төлбөрөө шилжүүлсэн'}
          icon="checkmark-circle-outline"
          disabled={paidMut.isPending || !pay}
          onPress={() =>
            Alert.alert('Шилжүүлсэн үү?', `${Math.round(data.amount).toLocaleString()}₮-ийг "${data.reference}" утгатайгаар шилжүүлсэн бол дэлгүүрт мэдэгдэнэ.`, [
              { text: 'Болих', style: 'cancel' },
              { text: 'Шилжүүлсэн', onPress: () => paidMut.mutate() },
            ])
          }
        />
      ) : data.state === 'buyer_paid' ? (
        <View style={styles.waiting}>
          <Ionicons name="time-outline" size={16} color={C.warning} />
          <Text style={[styles.muted, { flex: 1, color: C.text }]}>
            Дэлгүүр дансаа шалгаад баталгаажуулахыг хүлээж байна.{data.shopPhone ? ` Асуух зүйл байвал: ${data.shopPhone}` : ''}
          </Text>
        </View>
      ) : null}

      <Text style={styles.tiny}>eseller.mn таны мөнгийг хадгалдаггүй — зөвхөн дээрх данс, QR руу шилжүүлнэ үү.</Text>
    </AppCard>
  );
}

function CopyRow({ label, value, copyValue }: { label: string; value: string; copyValue?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <TouchableOpacity
      activeOpacity={0.84}
      accessibilityRole="button"
      accessibilityLabel={`${label} хуулах`}
      onPress={async () => {
        try {
          await Clipboard.setStringAsync(copyValue ?? value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // хуулж чадаагүй ч утга харагдсаар байна
        }
      }}
      style={styles.copyRow}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.copyLabel}>{label}</Text>
        <Text style={styles.copyValue} selectable>{value}</Text>
      </View>
      <Ionicons name={copied ? 'checkmark-circle' : 'copy-outline'} size={18} color={copied ? C.success : C.textSub} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: { gap: R.sm, marginBottom: R.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: R.xs },
  title: { ...F.h4, color: C.text },
  subTitle: { ...F.tiny, color: C.textSub, fontWeight: '900' },
  muted: { ...F.small, color: C.textSub, lineHeight: 19 },
  tiny: { ...F.tiny, color: C.textMuted, lineHeight: 16 },
  note: { ...F.small, color: C.text, backgroundColor: C.bgSection, borderRadius: UI.controlRadius, padding: R.sm },
  copyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: R.sm,
    backgroundColor: C.bgSection,
    borderRadius: UI.controlRadius,
    paddingHorizontal: R.md,
    paddingVertical: R.sm,
  },
  copyLabel: { ...F.tiny, color: C.textMuted, fontWeight: '800' },
  copyValue: { ...F.body, color: C.text, fontWeight: '900' },
  qr: { width: 200, height: 200, borderRadius: UI.controlRadius, backgroundColor: '#FFFFFF' },
  waiting: {
    flexDirection: 'row',
    gap: R.xs,
    alignItems: 'flex-start',
    backgroundColor: C.warning + '1A',
    borderRadius: UI.controlRadius,
    padding: R.sm,
  },
});
