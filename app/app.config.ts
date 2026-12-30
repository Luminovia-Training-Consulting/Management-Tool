export default defineAppConfig({
  ui: {
    colors: {
      primary: 'blue',
      neutral: 'slate',
    },
    button: {
      slots: {
        base: 'min-h-10 rounded-xl font-semibold gap-2 transition-[background-color,border-color,box-shadow,transform] duration-150 active:scale-[0.98] focus-visible:ring-3 focus-visible:ring-primary/30 cursor-pointer',
      },
    },
    card: {
      slots: {
        root: 'rounded-2xl shadow-2xs',
      },
    },
    modal: {
      slots: {
        content: 'rounded-3xl shadow-2xl',
      },
    },
    slideover: {
      slots: {
        content: 'shadow-2xl',
      },
    },
    input: {
      slots: {
        base: 'min-h-10 rounded-xl',
      },
    },
    select: {
      slots: {
        base: 'min-h-10 rounded-xl',
      },
    },
    textarea: {
      slots: {
        base: 'rounded-xl',
      },
    },
    badge: {
      slots: {
        base: 'rounded-full font-semibold',
      },
    },
  },
})
