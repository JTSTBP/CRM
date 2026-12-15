interface LoginResponse {
    token: string;
    user: { role: string; [key: string]: unknown };
}

export async function requestLogin(url: string, credentials: { email: string; password: string; loginType: string }, timeoutMs = 60000): Promise<LoginResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(credentials),
            signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.message || `The login service is unavailable (${response.status}). Please try again shortly.`);
        if (!data?.token || !data?.user?.role) throw new Error('The login service returned an invalid response. Please try again shortly.');
        return data;
    } catch (error) {
        if (controller.signal.aborted) throw new Error('The server is taking too long to respond. Please wait a minute and try signing in again.');
        if (error instanceof TypeError) throw new Error('Unable to reach the login server. Check your connection and try again.');
        throw error;
    } finally {
        clearTimeout(timer);
    }
}
