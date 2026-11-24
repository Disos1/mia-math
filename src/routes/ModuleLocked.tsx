/** Shown only when the server says this account has no access to the module. */
export function ModuleLocked({ onParent }: { onParent: () => void }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center" dir="rtl">
      <div className="text-7xl mb-6">🔒</div>
      <h1 className="text-2xl font-bold text-[#2D3047] mb-2">המודול הזה עוד לא פתוח בחשבון</h1>
      <p className="text-gray-500 max-w-xs mb-8">אפשר לבדוק את זה במסך ההורים.</p>
      <button onClick={onParent} className="text-sm text-gray-400 underline">מסך הורים</button>
    </div>
  );
}
