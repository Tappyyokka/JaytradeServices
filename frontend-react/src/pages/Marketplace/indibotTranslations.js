const en = {
  prompts: ["What's popular here?", "Best product under 10k", "How do I track my order?"],
  greeting: "Hi, I’m IndiBot. Ask me about products, prices, or how to shop on Indipay Superstore.",
  assistant: "Superstore assistant", language: "Chat language", open: "Open IndiBot", close: "Close IndiBot",
  conversation: "IndiBot conversation", ask: "Ask IndiBot", placeholder: "Ask about a product…", send: "Send message",
  tabs: { shop: "Superstore Home", categories: "Browse categories", cart: "Open cart", wishlist: "Open wishlist", wallet: "Open wallet", orders: "Open orders" },
  support: {
    orders: "Sign in and open Orders, then choose Track order for the latest status. Delivery can move through Confirmed, Packed, Shipped, and Delivered.",
    merchant: "Existing approved merchants can manage their stores through the seller dashboard. New merchant subscriptions are currently unavailable.",

refund: "Open Orders to find your previous purchase. Contact support for assistance with historical payments or refund requests.",

wallet: "Superstore no longer uses a separate spending wallet. Checkout and online payments are currently unavailable. You can manage your Customer Money through the main Indipay wallet.",
    wishlist: "Tap the heart on a product to save it. Open Wishlist from the profile dropdown to view your saved products.",
    cart: "Add an available product to your cart, then open Cart in the profile dropdown. You can adjust quantities and review the total before checkout.",
    categories: "Browse Electronics, Fashion, Grocery, Beauty, Home & Living, and Accessories. Choose a category or search by product or seller name.",
  },
  budgetHint: "Try a budget like “under ₹10,000” or “up to 5k”.",
  notFound: "I couldn’t find a matching product in the current catalog. Try its full name or a category like Electronics.",
  several: "I found a few matches. Which one are you looking for?",
  help: "Hi! Ask me about products, prices, stock, popular picks, budgets, orders, or becoming a merchant.",
  fallback: "I can help with the Superstore catalog and shopping. Try “What’s popular?”, “Best product under 10k”, or the name of a product.",
  noStock: "Currently out of stock.", sample: "This is a sample listing for browsing.",
  price: (name, price, seller) => name + " costs " + price + (seller ? " from " + seller : "") + ".",
  savings: (price) => "Savings: " + price + ".",
  rating: (value) => "Rated " + value + " out of 5.",
  stock: (quantity) => quantity + " in stock.",
  range: (price, exclusive) => (exclusive ? " under " : " up to ") + price,
  noMatch: (range, category) => "I couldn’t find an available match" + range + (category ? " in " + category : "") + ". Try another category or budget.",
  picks: { lowest: "Lowest-priced", trending: "Trending", rated: "Highest-rated" },
  recommendation: (pick, range, description) => pick + " match" + range + ": " + description,
  salesNote: " I don’t have sales counts, so this uses the catalog’s available signals.",
};

const ml = {
  prompts: ["ജനപ്രിയ ഉൽപ്പന്നങ്ങൾ ഏതൊക്കെ?", "₹10,000-ൽ താഴെയുള്ള മികച്ച ഉൽപ്പന്നം", "എന്റെ ഓർഡർ എങ്ങനെ ട്രാക്ക് ചെയ്യാം?"],
  greeting: "നമസ്കാരം! ഞാൻ IndiBot. Indipay Superstore-ലെ ഉൽപ്പന്നങ്ങൾ, വില, ഷോപ്പിംഗ് എന്നിവയെക്കുറിച്ച് ചോദിക്കാം.",
  assistant: "സൂപ്പർസ്റ്റോർ സഹായി", language: "ചാറ്റിന്റെ ഭാഷ", open: "IndiBot തുറക്കുക", close: "IndiBot അടയ്ക്കുക",
  conversation: "IndiBot സംഭാഷണം", ask: "IndiBot-നോട് ചോദിക്കുക", placeholder: "ഉൽപ്പന്നത്തെക്കുറിച്ച് ചോദിക്കൂ…", send: "സന്ദേശം അയയ്ക്കുക",
  tabs: { shop: "സൂപ്പർസ്റ്റോർ ഹോം", categories: "വിഭാഗങ്ങൾ കാണുക", cart: "കാർട്ട് തുറക്കുക", wishlist: "വിഷ്‌ലിസ്റ്റ് തുറക്കുക", wallet: "വാലറ്റ് തുറക്കുക", orders: "ഓർഡറുകൾ കാണുക" },
  support: {
    merchant: "അംഗീകാരം ലഭിച്ച വ്യാപാരികൾക്ക് Seller Dashboard വഴി സ്റ്റോർ നിയന്ത്രിക്കാം. പുതിയ വ്യാപാരി സബ്സ്ക്രിപ്ഷനുകൾ ഇപ്പോൾ ലഭ്യമല്ല.",

refund: "മുമ്പത്തെ വാങ്ങലുകൾ കാണാൻ ഓർഡറുകൾ തുറക്കുക. പണമിടപാടുകളും റീഫണ്ടും സംബന്ധിച്ച സഹായത്തിന് സപ്പോർട്ടുമായി ബന്ധപ്പെടുക.",

wallet: "സൂപ്പർസ്റ്റോറിന് ഇനി പ്രത്യേക വാലറ്റ് ഇല്ല. ചെക്കൗട്ടും ഓൺലൈൻ പേയ്‌മെന്റുകളും നിലവിൽ ലഭ്യമല്ല. നിങ്ങളുടെ Customer Money പ്രധാന Indipay വാലറ്റിലൂടെ നിയന്ത്രിക്കാം.",
    orders: "അക്കൗണ്ടിൽ പ്രവേശിച്ച് ഓർഡറുകൾ തുറക്കുക. ഇപ്പോഴത്തെ നില കാണാൻ ‘Track order’ തിരഞ്ഞെടുക്കുക.",
    wishlist: "ഇഷ്ടപ്പെട്ട ഉൽപ്പന്നം സൂക്ഷിക്കാൻ ഹൃദയ ചിഹ്നം അമർത്തുക. സൂക്ഷിച്ചവ കാണാൻ പ്രൊഫൈൽ മെനുവിൽ നിന്ന് വിഷ്‌ലിസ്റ്റ് തുറക്കുക.",
    cart: "ലഭ്യമായ ഉൽപ്പന്നം ചേർത്ത ശേഷം പ്രൊഫൈൽ മെനുവിൽ നിന്ന് കാർട്ട് തുറക്കുക. ചെക്കൗട്ടിന് മുമ്പ് എണ്ണവും ആകെ തുകയും പരിശോധിക്കാം.",
    categories: "ഇലക്ട്രോണിക്സ്, ഫാഷൻ, പലചരക്ക്, സൗന്ദര്യവർധക വസ്തുക്കൾ, വീട്ടുപകരണങ്ങൾ, ആക്സസറികൾ തുടങ്ങിയ വിഭാഗങ്ങൾ കാണാം. ഉൽപ്പന്നത്തിന്റെയോ സ്റ്റോറിന്റെയോ പേരും തിരയാം.",
  },
  budgetHint: "‘₹10,000-ൽ താഴെ’ എന്നോ ‘5000 രൂപ വരെ’ എന്നോ ചോദിച്ചുനോക്കൂ.",
  notFound: "ചേരുന്ന ഉൽപ്പന്നം ഇപ്പോഴത്തെ കാറ്റലോഗിൽ കണ്ടെത്താനായില്ല. മുഴുവൻ പേരോ ഇലക്ട്രോണിക്സ് പോലുള്ള ഒരു വിഭാഗമോ ഉപയോഗിച്ച് നോക്കൂ.",
  several: "ഒന്നിലധികം ഉൽപ്പന്നങ്ങൾ കണ്ടെത്തി. ഏതാണെന്ന് തിരഞ്ഞെടുക്കൂ.",
  help: "നമസ്കാരം! ഉൽപ്പന്നങ്ങൾ, വില, സ്റ്റോക്ക്, ബജറ്റ്, ഓർഡറുകൾ, വ്യാപാരി രജിസ്ട്രേഷൻ എന്നിവയെക്കുറിച്ച് ചോദിക്കാം.",
  fallback: "സൂപ്പർസ്റ്റോറിലെ ഉൽപ്പന്നങ്ങൾ കണ്ടെത്താൻ ഞാൻ സഹായിക്കാം. ‘ജനപ്രിയ ഉൽപ്പന്നങ്ങൾ’ എന്നോ ‘₹10,000-ൽ താഴെയുള്ള മികച്ച ഉൽപ്പന്നം’ എന്നോ ചോദിച്ചുനോക്കൂ.",
  noStock: "ഇപ്പോൾ സ്റ്റോക്കില്ല.", sample: "ഇത് മാതൃകയായി കാണിച്ചിരിക്കുന്ന ഉൽപ്പന്നമാണ്.",
  price: (name, price, seller) => name + " · വില " + price + (seller ? " · സ്റ്റോർ " + seller : "") + ".",
  savings: (price) => "ലാഭം " + price + ".",
  rating: (value) => "റേറ്റിംഗ് 5-ൽ " + value + ".",
  stock: (quantity) => "സ്റ്റോക്കിൽ " + quantity + " എണ്ണം ലഭ്യമാണ്.",
  range: (price, exclusive) => " · " + price + (exclusive ? "ൽ താഴെ" : " വരെ"),
  noMatch: (range, category) => (category ? category + " വിഭാഗത്തിൽ " : "") + "ചേരുന്ന ഉൽപ്പന്നം ലഭ്യമല്ല" + range + ". മറ്റൊരു വിഭാഗമോ ബജറ്റോ നോക്കൂ.",
  picks: { lowest: "കുറഞ്ഞ വിലയുള്ളത്", trending: "ജനപ്രിയമായത്", rated: "മികച്ച റേറ്റിംഗ് ഉള്ളത്" },
  recommendation: (pick, range, description) => pick + range + ". " + description,
  salesNote: " കാറ്റലോഗിലെ ലഭ്യമായ വിവരങ്ങൾ അടിസ്ഥാനമാക്കിയാണ് ഈ നിർദ്ദേശം.",
};

export const indibotCopy = { en, ml };
