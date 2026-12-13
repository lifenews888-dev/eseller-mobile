import { useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, put } from '../../src/services/api';
import { uploadImage } from '../../src/lib/uploadImage';
import { useAuth } from '../../src/store/auth';
import { C, F, R, UI } from '../../src/shared/design';
import { AppButton, AppCard, AppHeader, AppScreen, AppTopBar } from '../../src/shared/ui/AppUI';
import { RequireAuthScreen } from '../../src/shared/ui/RequireAuthScreen';
import { PhoneVerifyCard } from '../../src/components/PhoneVerifyCard';

export default function EditProfileScreen() {
  const { user } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [avatar, setAvatar] = useState(user?.avatar || '');
  // Verify.MN: утсыг зөвхөн баталгаажуулалтаар (144773 руу SMS) солино
  const [verifyPhone, setVerifyPhone] = useState<string | null>(null);
  const qc = useQueryClient();
  const { data: settings } = useQuery<any>({
    queryKey: ['user-settings'],
    queryFn: () => get('/user/settings'),
    enabled: !!user,
  });
  const verifyEnabled = !!settings?.phoneVerifyEnabled;
  const savedPhone: string = settings?.phone ?? user?.phone ?? '';
  const phoneVerified = !!settings?.phoneVerifiedAt && phone.trim() === savedPhone;

  const finishVerify = async (verificationId: string) => {
    try {
      const res: any = await post('/verify/complete', { id: verificationId });
      const current = useAuth.getState().user;
      if (current && res?.phone) useAuth.setState({ user: { ...current, phone: res.phone } });
      if (res?.phone) setPhone(res.phone);
      qc.invalidateQueries({ queryKey: ['user-settings'] });
      Alert.alert('Амжилттай', 'Утасны дугаар баталгаажлаа.');
    } catch (e: any) {
      Alert.alert('Алдаа', e?.message || 'Утас холбоход алдаа гарлаа.');
    } finally {
      setVerifyPhone(null);
    }
  };

  const saveMut = useMutation({
    mutationFn: async (data: { name: string; phone: string }) => {
      let avatarUrl = avatar || undefined;
      if (avatarUrl && !/^https?:\/\//i.test(avatarUrl)) avatarUrl = await uploadImage(avatarUrl);
      const res: any = await put('/user/settings', { ...data, ...(avatarUrl ? { avatar: avatarUrl } : {}) });
      const needsVerify = !!res?.phoneNeedsVerification;
      // Баталгаажуулалт шаардлагатай бол утас хадгалагдаагүй — хуучин утсыг үлдээнэ
      return { name: data.name, ...(needsVerify ? {} : { phone: data.phone }), avatar: avatarUrl, needsVerify, newPhone: data.phone };
    },
    onSuccess: (saved) => {
      const current = useAuth.getState().user;
      const { needsVerify, newPhone, ...patch } = saved;
      if (current) useAuth.setState({ user: { ...current, ...patch } });
      if (saved.avatar) setAvatar(saved.avatar);
      if (needsVerify) {
        setVerifyPhone(newPhone);
        Alert.alert('Утсаа баталгаажуулна уу', 'Нэр, зураг хадгалагдлаа. Шинэ утасны дугаараа SMS-ээр баталгаажуулна уу.');
        return;
      }
      Alert.alert('Амжилттай', 'Профайл хадгалагдлаа.');
    },
    onError: (error: any) => Alert.alert('Алдаа', error?.message || 'Профайл хадгалж чадсангүй.'),
  });

  const pickAvatar = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (!result.canceled) setAvatar(result.assets[0].uri);
  };

  const save = () => {
    if (!name.trim()) {
      Alert.alert('Нэр оруулна уу');
      return;
    }
    saveMut.mutate({ name: name.trim(), phone: phone.trim() });
  };

  if (!user) {
    return (
      <RequireAuthScreen
        title="Профайл засах"
        subtitle="Профайлын мэдээллээ шинэчлэхийн тулд нэвтэрнэ үү."
        icon="person-outline"
        accent={C.primary}
        returnTo="/edit-profile"
      />
    );
  }

  return (
    <AppScreen keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ headerShown: false }} />
      <AppTopBar eyebrow="Профайл" title="Профайл засах" showBack={false} />
      <AppHeader
        title="Профайл засах"
        subtitle="Нэр, утас болон зураг зэрэг үндсэн мэдээллээ шинэчилнэ."
        icon="person-outline"
        accent={C.primary}
      />

      <AppCard style={styles.avatarCard}>
        <TouchableOpacity activeOpacity={0.86} style={styles.avatarWrap} onPress={pickAvatar}>
          {avatar ? (
            <Image source={{ uri: avatar }} style={styles.avatarImg} />
          ) : (
            <Ionicons name="person-outline" size={40} color={C.textMuted} />
          )}
          <View style={styles.cameraIcon}>
                <Ionicons name="camera-outline" size={15} color={C.bgCard} />
          </View>
        </TouchableOpacity>
        <Text style={styles.avatarTitle}>{user?.name || 'Хэрэглэгч'}</Text>
        <Text style={styles.avatarSub}>{user?.email || user?.phone || 'Профайлын мэдээлэл'}</Text>
      </AppCard>

      <AppCard style={styles.formCard}>
        <Field label="Нэр" icon="person-outline" value={name} onChangeText={setName} placeholder="Таны нэр" />
        <Field label="Утас" icon="call-outline" value={phone} onChangeText={(v) => { setPhone(v); setVerifyPhone(null); }} placeholder="Утасны дугаар" keyboardType="phone-pad" />
        {verifyEnabled && phoneVerified ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: -R.xs }}>
            <Ionicons name="shield-checkmark" size={14} color={C.success} />
            <Text style={{ ...F.tiny, color: C.success, fontWeight: '900' }}>Баталгаажсан дугаар</Text>
          </View>
        ) : null}
        {verifyEnabled && !phoneVerified && phone.trim() && !verifyPhone ? (
          <AppButton
            label="Утсаа баталгаажуулах"
            icon="shield-checkmark-outline"
            variant="ghost"
            onPress={() => setVerifyPhone(phone.trim())}
          />
        ) : null}

        <Text style={styles.label}>Имэйл</Text>
        <View style={styles.readonlyField}>
          <Ionicons name="mail-outline" size={18} color={C.textMuted} />
          <Text style={styles.readonlyText}>{user?.email || '-'}</Text>
        </View>
      </AppCard>

      {verifyPhone ? (
        <PhoneVerifyCard phone={verifyPhone} purpose="link" onVerified={finishVerify} onCancel={() => setVerifyPhone(null)} />
      ) : null}

      <AppButton
        label={saveMut.isPending ? 'Хадгалж байна' : 'Хадгалах'}
        icon="checkmark"
        disabled={saveMut.isPending}
        onPress={save}
      />

      {saveMut.isPending ? <ActivityIndicator color={C.brand} style={styles.saving} /> : null}
    </AppScreen>
  );
}

function Field({
  label,
  icon,
  value,
  onChangeText,
  placeholder,
  keyboardType,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'phone-pad';
}) {
  return (
    <View style={styles.fieldBlock}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputWrap}>
        <Ionicons name={icon} size={18} color={C.textMuted} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={C.textMuted}
          keyboardType={keyboardType}
          style={styles.input}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  avatarCard: { alignItems: 'center', marginBottom: R.md },
  avatarWrap: {
    width: 104,
    height: 104,
    borderRadius: R.full,
    backgroundColor: C.bgSection,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.border,
  },
  avatarImg: { width: 104, height: 104, borderRadius: R.full },
  cameraIcon: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 30,
    height: 30,
    borderRadius: R.full,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: C.bgCard,
  },
  avatarTitle: { ...F.h4, color: C.text, marginTop: R.md },
  avatarSub: { ...F.small, color: C.textMuted, marginTop: 2 },
  formCard: { marginBottom: R.md },
  fieldBlock: { marginBottom: R.md },
  label: { ...F.small, color: C.textSub, fontWeight: '900', marginBottom: R.sm },
  inputWrap: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: R.sm,
    backgroundColor: C.bgSection,
    borderRadius: UI.controlRadius,
    paddingHorizontal: R.md,
    borderWidth: 1,
    borderColor: C.border,
  },
  input: { flex: 1, color: C.text, fontSize: 14, paddingVertical: R.sm },
  readonlyField: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: R.sm,
    backgroundColor: C.bgSection,
    borderRadius: UI.controlRadius,
    paddingHorizontal: R.md,
    borderWidth: 1,
    borderColor: C.border,
  },
  readonlyText: { ...F.small, color: C.textMuted },
  saving: { marginTop: R.md },
});
