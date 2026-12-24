// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Weather and places from GNOME's own library (GWeather), the one GNOME Weather uses.
// The forecast comes from MET Norway, whose terms ask for a visible credit: it is in the
// widget's settings.
import GLib from 'gi://GLib';
import GWeather from 'gi://GWeather?version=4.0';

const {ConditionPhenomenon: What, Sky, SpeedUnit, TemperatureUnit} = GWeather;

let cities = null;
/// Every city GWeather knows (about 40 ms the first time, so only when somebody searches)
function allCities() {
    if (cities)
        return cities;
    cities = [];
    const walk = place => {
        if (place.get_level() === GWeather.LocationLevel.CITY) {
            cities.push({name: place.get_name(), country: place.get_country_name() ?? '', place});
            return;
        }
        for (let child = place.next_child(null); child; child = place.next_child(child))
            walk(child);
    };
    walk(GWeather.Location.get_world());
    return cities;
}

const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function regionOf(place) {
    for (let up = place.get_parent(); up; up = up.get_parent()) {
        if (up.get_level() === GWeather.LocationLevel.ADM1)
            return up.get_name();
    }
    return null;
}

/// Cities whose name starts with the text (then those that contain it), as
/// {name, country, zone, lat, lon}
export function findCities(text, most = 6) {
    const want = plain(text.trim());
    if (!want)
        return [];
    const starts = [], contains = [];
    for (const city of allCities()) {
        const at = plain(city.name).indexOf(want);
        if (at === 0)
            starts.push(city);
        else if (at > 0)
            contains.push(city);
    }
    const byName = (a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name);
    const found = [...starts.sort(byName), ...contains.sort(byName)].slice(0, most);
    return found.map(({name, country, place}) => {
        const [lat, lon] = place.get_coords();
        // "Paris, Texas" where the country does not tell two of them apart
        if (found.some(c => c.place !== place && c.name === name && c.country === country))
            country = regionOf(place) ?? country;
        return {name, country, zone: place.get_timezone_str() ?? '', lat, lon};
    });
}

function kindOf(info) {
    const [ok, what] = info.get_value_conditions();
    if (ok && what !== What.NONE && what !== What.INVALID) {
        if ([What.SNOW, What.SNOW_GRAINS, What.ICE_CRYSTALS].includes(what))
            return 'snow';
        if ([What.ICE_PELLETS, What.HAIL, What.SMALL_HAIL].includes(what))
            return 'sleet';
        if ([What.MIST, What.FOG, What.HAZE, What.SMOKE].includes(what))
            return 'fog';
        if ([What.FUNNEL_CLOUD, What.TORNADO, What.SQUALL].includes(what))
            return 'thunder';
        return 'rain';
    }
    const [known, sky] = info.get_value_sky();
    return !known ? 'cloudy' : sky === Sky.CLEAR ? 'clear' : [Sky.FEW, Sky.SCATTERED].includes(sky) ? 'partly' : 'cloudy';
}

const number = ([ok, value]) => (ok ? value : null);
const UNITS = {auto: TemperatureUnit.DEFAULT, celsius: TemperatureUnit.CENTIGRADE, fahrenheit: TemperatureUnit.FAHRENHEIT};

function describe(info) {
    const what = info.get_value_conditions(), known = what[0] && what[1] !== What.NONE;
    const text = known ? info.get_conditions() : info.get_sky();
    return text ? text[0].toLocaleUpperCase() + text.slice(1) : '';
}

export class Forecast {
    /// city: {name, lat, lon}; unit: 'auto' (the system's), 'celsius' or 'fahrenheit'; changed() is called when there is news
    constructor(city, unit, changed) {
        this._unit = UNITS[unit] ?? UNITS.auto;
        const place = GWeather.Location.get_world().find_nearest_city(city.lat, city.lon);
        this._info = new GWeather.Info({
            // the weather service asks who is asking, and where to reach them
            application_id: 'io.github.areeb-mansoor.Orchard',
            contact_info: 'https://github.com/areeb-mansoor/orchard-gnome/issues',
            enabled_providers: GWeather.Provider.METAR | GWeather.Provider.MET_NO,
        });
        this._info.set_location(place);
        this._id = this._info.connect_after('updated', () => {
            this.failed = this._info.network_error();
            if (this._info.is_valid())
                this.data = this._read();
            changed();
        });
        this._info.update();
    }

    update() {
        this._info.update();
    }

    _read() {
        const info = this._info, now = GLib.DateTime.new_now_local();
        const temperature = i => number(i.get_value_temp(this._unit));
        const list = info.get_forecast_list();
        const steps = list.map(step => ({
            time: GLib.DateTime.new_from_unix_local(step.get_value_update()[1]),
            temp: temperature(step), kind: kindOf(step), day: step.is_daytime(),
        })).filter(s => s.temp !== null && s.time.to_unix() > now.to_unix() - 3600);

        const wind = number(info.get_value_wind(SpeedUnit.MS));
        const temp = temperature(info) ?? steps[0]?.temp ?? null;
        // the nearest station does not always say how the sky looks; then the forecast does
        const sky = info.get_value_sky()[0] || info.get_value_conditions()[0] ? info
            : list.find(i => i.get_value_update()[1] > now.to_unix() - 1800) ?? info;
        const days = [];
        for (const step of steps) {
            const date = step.time.format('%Y%m%d');
            let day = days.find(d => d.date === date);
            if (!day)
                days.push(day = {date, time: step.time, low: Infinity, high: -Infinity, noon: Infinity});
            day.low = Math.min(day.low, step.temp);
            day.high = Math.max(day.high, step.temp);
            const fromNoon = Math.abs(step.time.get_hour() - 13);
            if (fromNoon < day.noon)
                [day.noon, day.kind] = [fromNoon, step.kind];
        }
        if (days[0] && temp !== null && days[0].date === now.format('%Y%m%d')) {
            days[0].low = Math.min(days[0].low, temp);
            days[0].high = Math.max(days[0].high, temp);
        }
        return {
            temp, feels: number(info.get_value_apparent(this._unit)),
            text: describe(sky), kind: kindOf(sky), day: info.is_daytime(),
            humidity: info.get_humidity(), wind: wind === null ? '' : `${Math.round(wind)} m/s`,
            hours: steps.filter(s => s.time.to_unix() > now.to_unix() + 1800), days,
        };
    }

    destroy() {
        this._info.disconnect(this._id);
        this._info.abort();
        this._info = null;
    }
}
