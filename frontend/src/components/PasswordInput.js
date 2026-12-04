import React, { useState } from 'react';

// Password box with a show / hide button, so a typing mistake can be spotted before logging in.
function PasswordInput({ value, onChange, placeholder, required, autoComplete }) {
  const [visible, setVisible] = useState(false);
  return (
    <div style={{position: 'relative'}}>
      <input
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        required={required}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        style={{paddingRight: '44px'}}
      />
      <button
        type="button"
        onClick={() => setVisible(!visible)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        style={{position: 'absolute', right: '6px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', fontSize: '18px', cursor: 'pointer', padding: '6px'}}
      >{visible ? '🙈' : '👁'}</button>
    </div>
  );
}

export default PasswordInput;
