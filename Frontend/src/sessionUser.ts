export function storeSessionUser(user: Record<string, unknown>) {
    const profile = { ...user };
    delete profile.password;
    delete profile.appPassword;
    localStorage.setItem('user', JSON.stringify(profile));
}

export function cleanStoredUser() {
    const stored = localStorage.getItem('user');
    if (!stored) return;
    try {
        const user = JSON.parse(stored);
        if (!user || typeof user !== 'object' || Array.isArray(user)) throw new Error();
        if ('password' in user || 'appPassword' in user) storeSessionUser(user);
    } catch {
        localStorage.removeItem('user');
        localStorage.removeItem('token');
        localStorage.removeItem('loginDate');
    }
}
