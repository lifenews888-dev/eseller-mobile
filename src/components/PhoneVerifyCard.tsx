import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PhoneVerifyAPI } from '../services/api';
import { C, F, R, UI } from '../shared/design';
import { AppButton, AppCard } from '../shared/ui/AppUI';

/**
 * Verify.MN утас баталгаажуулалт: хэрэглэгч гарсан текстийг өөрийн утаснаас 144773 руу
 * SMS-ээр илгээнэ. "Мессеж апп нээх" товч текстийг бэлдсэн мессежийн аппыг нээнэ.
 */
type StartData = {
  id: string;
  phone: string;
  text: string;
  shortcode: string;
  smsUri: string;
  displayInstruction: string;
  expiresAt: string;
};

type Phase = 'starting' | 'waiting' | 'verified' | 'expired' | 'error';

function smsLink(d: StartData) {
  // iOS: sms:NUMBER&body=, Android: sms:NUMBER?body=
  const sep = Platform.OS === 'ios' ? '&' : '?';
  return `sms:${d.shortcode}${sep}body=${encodeURIComponent(d.text)}`;
}

export function PhoneVerifyCard({
  phone,
  purpose = 'link',
  onVerified,
  onCancel,
}: {
  phone: string;
  purpose?: 'register' | 'link';
  onVerified: (verificationId: string) => void;
  onCancel?: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [data, setData] = useState<StartData | null>(null);
  const [error, setError] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(300);
  const doneRef = useRef(false);
  const onVerifiedRef = useRef(onVerified);
  useEffect(() => {
    onVerifiedRef.current = onVerified;
  }, [onVerified]);

  const start = useCallback(async () => {
    doneRef.current = false;
    setPhase('starting');
    setError('');
    setData(null);
    try {
      const res = (await PhoneVerifyAPI.start(phone, purpose)) as unknown as StartData;
      if (!res?.id) throw new Error('Баталгаажуулалт эхлүүлж чадсангүй');
      setData(res);
      setPhase('waiting');
    } catch (e: any) {
      setError(e?.message || 'Баталгаажуулалт эхлүүлж чадсангүй');
      setPhase('error');
    }
  }, [phone, purpose]);

  useEffect(() => {
    void start();
  }, [start]);

  // 3 секунд тутам төлөв шалгана
  useEffect(() => {
    if (phase !== 'waiting' || !data) return;
    const poll = setInterval(async () => {
      try {
        const res: any = await PhoneVerifyAPI.status(data.id);
        if (res?.status === 'VERIFIED' && !doneRef.current) {
          doneRef.current = true;
          setPhase('verified');
          onVerifiedRef.current(data.id);
        } else if (res?.status === 'EXPIRED' || res?.status === 'USED') {
          setPhase('expired');
        }
      } catch {
        // сүлжээ түр тасарвал дараагийн асуултаар үргэлжилнэ
      }
    }, 3000);
    return () => clearInterval(poll);
  }, [phase, data]);

  useEffect(() => {
    if (phase !== 'waiting' || !data) return;
    const tick = () => setSecondsLeft(Math.max(0, Math.round((new Date(data.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [phase, data]);

  const openSms = async () => {
    if (!data) return;
    try {
      await Linking.openURL(smsLink(data));
    } catch {
      Alert.alert('Мессеж апп нээгдсэнгүй', `"${data.text}" гэж ${data.shortcode} руу SMS илгээнэ үү.`);
    }
  };

  if (phase === 'starting') {
    return (
      <AppCard style={styles.card}>
        <ActivityIndicator color={C.brand} />
        <Text style={styles.muted}>Баталгаажуулалт бэлдэж байна...</Text>
      </AppCard>
    );
  }

  if (phase === 'error' || phase === 'expired') {
    return (
      <AppCard style={styles.card}>
        <Text style={styles.muted}>{phase === 'error' ? error : 'Хугацаа дууслаа. Шинэ текст аваад дахин илгээнэ үү.'}</Text>
        <View style={{ flexDirection: 'row', gap: R.sm }}>
          <AppButton label="Дахин эхлүүлэх" icon="refresh" onPress={start} style={{ flex: 1 }} />
          {onCancel ? <AppButton label="Болих" variant="ghost" onPress={onCancel} style={{ flex: 1 }} /> : null}
        </View>
      </AppCard>
    );
  }

  if (phase === 'verified') {
    return (
      <AppCard style={[styles.card, { borderColor: C.success + '55' }]}>
        <View style={styles.row}>
          <Ionicons name="checkmark-circle" size={20} color={C.success} />
          <Text style={[styles.title, { color: C.success }]}>{data?.phone} дугаар баталгаажлаа</Text>
        </View>
      </AppCard>
    );
  }

  if (!data) return null;

  return (
    <AppCard style={styles.card}>
      <View style={styles.row}>
        <Ionicons name="chatbubble-ellipses-outline" size={20} color={C.brand} />
        <Text style={styles.title}>Утсаа баталгаажуулна уу</Text>
      </View>
      <Text style={styles.muted}>
        {data.phone} дугаараасаа доорх текстийг {data.shortcode} руу SMS-ээр илгээнэ үү. Код ирэхгүй — та өөрөө илгээнэ.
      </Text>
      <View style={styles.codeRow}>
        <View style={styles.codeBox}>
          <Text style={styles.codeLabel}>Текст</Text>
          <Text style={styles.codeValue} selectable>{data.text}</Text>
        </View>
        <View style={styles.codeBox}>
          <Text style={styles.codeLabel}>Дугаар</Text>
          <Text style={styles.codeValue} selectable>{data.shortcode}</Text>
        </View>
      </View>
      <AppButton label="Мессеж апп нээх" icon="send-outline" onPress={openSms} />
      <Text style={styles.tiny}>
        Том, жижиг үсгийг яг адил бичнэ. Хоёр SIM-тэй бол энэ дугаарын SIM-ээс илгээнэ. Операторын SMS-ийн энгийн төлбөр гарна.
      </Text>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <View style={styles.row}>
          <ActivityIndicator size="small" color={C.textMuted} />
          <Text style={styles.tiny}>
            SMS хүлээж байна · {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
          </Text>
        </View>
        {onCancel ? (
          <Text onPress={onCancel} style={[styles.tiny, { fontWeight: '900', color: C.textSub }]}>Болих</Text>
        ) : null}
      </View>
    </AppCard>
  );
}

const styles = StyleSheet.create({
  card: { gap: R.sm, marginBottom: R.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: R.xs },
  title: { ...F.h4, color: C.text },
  muted: { ...F.small, color: C.textSub, lineHeight: 19 },
  tiny: { ...F.tiny, color: C.textMuted, lineHeight: 16 },
  codeRow: { flexDirection: 'row', gap: R.sm },
  codeBox: { flex: 1, alignItems: 'center', backgroundColor: C.bgSection, borderRadius: UI.controlRadius, paddingVertical: R.sm },
  codeLabel: { ...F.tiny, color: C.textMuted, fontWeight: '800' },
  codeValue: { fontSize: 24, fontWeight: '900', color: C.text, letterSpacing: 3 },
});
