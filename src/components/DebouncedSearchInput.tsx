import React, { useEffect, useRef, useState } from 'react';

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
  delayMs?: number;
};

/**
 * Ô tìm kiếm tự giữ chữ đang gõ: mỗi phím bấm chỉ vẽ lại chính ô này (rất nhẹ).
 * Bảng danh sách bên ngoài chỉ được lọc lại 1 lần sau khi ngừng gõ `delayMs` mili-giây,
 * nên gõ tìm kiếm không còn bị khựng khi danh sách dài.
 */
const DebouncedSearchInput: React.FC<Props> = ({ value, onValueChange, delayMs = 200, ...inputProps }) => {
  const [text, setText] = useState(value);
  const lastSentRef = useRef(value);
  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;

  // Bên ngoài đổi giá trị (VD: bấm nút xóa tìm kiếm) → cập nhật ô nhập theo
  useEffect(() => {
    if (value !== lastSentRef.current) {
      lastSentRef.current = value;
      setText(value);
    }
  }, [value]);

  useEffect(() => {
    if (text === lastSentRef.current) return;
    const t = window.setTimeout(() => {
      lastSentRef.current = text;
      onValueChangeRef.current(text);
    }, text === '' ? 0 : delayMs);
    return () => window.clearTimeout(t);
  }, [text, delayMs]);

  return <input {...inputProps} value={text} onChange={(e) => setText(e.target.value)} />;
};

export default DebouncedSearchInput;
